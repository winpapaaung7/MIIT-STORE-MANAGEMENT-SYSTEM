import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/prisma/client.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(databaseUrl) });
const apply = process.argv.includes("--apply");
const output = path.resolve("../reports/classroom-allocation-2026-10-07");
const activeRentalStatuses = ["pending", "approved", "active", "issued"];
const remarks = "System allocation requested by administrator: baseline classroom inventory for previously empty named rooms.";

// This is a scaled classroom bundle based on the equipment types used in the
// existing classrooms. It deliberately excludes laptop/rental inventory.
// Quantities fit the remaining available Storage stock for every empty room.
const classroomBundle: Record<string, number> = {
  "0001": 1, // ceiling fan
  "0002": 1, // air conditioner
  "0003": 1, // dry waste bin
  "0005": 1, // plastic waste bin
  "0007": 1, // white board
  "0008": 3, // chairs
  "0013": 1, // projector screen
  "0014": 1, // projector
  "0017": 1, // storage cabinet
  "0018": 3, // three-seat bench tables
};

type Move = {
  itemDetailId: number;
  detailCode: string;
  roomId: number;
  room: string;
};

try {
  const result = await prisma.$transaction(async (tx) => {
    const [store, classroomDepartment, admin] = await Promise.all([
      tx.room.findFirst({
        where: { department: { department_name: { in: ["Store", "Storage"] } }, building_name: { in: ["Storage", "Store"] } },
        include: { department: true },
      }),
      tx.department.findFirst({ where: { department_name: "Classroom" }, select: { department_id: true, department_name: true } }),
      apply ? tx.users.findFirst({ where: { status: "Active", role: { role_code: "ADMIN" } }, select: { user_id: true } }) : null,
    ]);
    if (!store) throw new Error("Store room not found");
    if (!classroomDepartment) throw new Error("Classroom department not found");
    if (apply && !admin) throw new Error("No active administrator is available for transfer attribution");

    const rooms = await tx.room.findMany({
      where: { department_id: classroomDepartment.department_id, status: true, building_name: { not: null }, item_detail: { none: {} } },
      select: { room_id: true, building_name: true },
      orderBy: { room_id: "asc" },
    });
    const namedRooms = rooms.filter((room) => room.building_name?.trim());
    const candidates = await tx.item_detail.findMany({
      where: {
        current_department_id: store.department_id,
        current_room_id: store.room_id,
        status: "Available",
        laptop_rental: { none: { rental_status: { in: activeRentalStatuses } } },
      },
      select: { item_detail_id: true, detail_code: true, item_id: true },
      orderBy: { detail_code: "asc" },
    });
    const stockByItem = new Map<string, typeof candidates>();
    for (const candidate of candidates) stockByItem.set(candidate.item_id, [...(stockByItem.get(candidate.item_id) ?? []), candidate]);

    const moves: Move[] = [];
    for (const room of namedRooms) {
      for (const [itemId, quantity] of Object.entries(classroomBundle)) {
        const stock = stockByItem.get(itemId) ?? [];
        if (stock.length < quantity) throw new Error(`Insufficient Storage stock for classroom item ${itemId}`);
        for (const detail of stock.splice(0, quantity)) {
          moves.push({ itemDetailId: detail.item_detail_id, detailCode: detail.detail_code, roomId: room.room_id, room: room.building_name! });
        }
      }
    }

    const plan = {
      generatedAt: new Date().toISOString(),
      apply,
      department: { id: classroomDepartment.department_id, name: classroomDepartment.department_name },
      store: { departmentId: store.department_id, roomId: store.room_id },
      rooms: namedRooms.map((room) => ({ id: room.room_id, name: room.building_name })),
      itemsPerRoom: Object.values(classroomBundle).reduce((total, quantity) => total + quantity, 0),
      plannedItems: moves.length,
      skippedUnnumberedRooms: rooms.length - namedRooms.length,
    };
    await mkdir(output, { recursive: true });
    await writeFile(path.join(output, "allocation-plan.json"), JSON.stringify({ ...plan, moves }, null, 2));
    if (!apply) return plan;

    const backupFolder = path.join(tmpdir(), "miit-inventory-backups");
    await mkdir(backupFolder, { recursive: true });
    const backup = path.join(backupFolder, `classroom-allocation-${Date.now()}.json`);
    await writeFile(backup, JSON.stringify({ store, moves, plan }, null, 2), { flag: "wx" });

    const byRoom = new Map<number, Move[]>();
    for (const move of moves) byRoom.set(move.roomId, [...(byRoom.get(move.roomId) ?? []), move]);
    const now = new Date();
    for (const group of byRoom.values()) {
      const first = group[0];
      const transfer = await tx.transfer.create({
        data: {
          transfer_code: `TRF-20261007-${randomUUID().slice(0, 8)}`,
          from_department_id: store.department_id,
          from_room_id: store.room_id,
          to_department_id: classroomDepartment.department_id,
          to_room_id: first.roomId,
          initiated_by: admin!.user_id,
          transfer_date: now,
          transfer_status: "Completed",
          remarks,
          transfer_item: { create: group.map((move) => ({ item_detail_id: move.itemDetailId, condition_before: "Available", item_status: "Available" })) },
        },
      });
      const updated = await tx.item_detail.updateMany({
        where: {
          item_detail_id: { in: group.map((move) => move.itemDetailId) },
          current_department_id: store.department_id,
          current_room_id: store.room_id,
          status: "Available",
          laptop_rental: { none: { rental_status: { in: activeRentalStatuses } } },
        },
        data: { current_department_id: classroomDepartment.department_id, current_room_id: first.roomId },
      });
      if (updated.count !== group.length) throw new Error(`Storage changed while preparing transfer ${transfer.transfer_code}`);
      await tx.activity_log.create({
        data: {
          action: "transferred",
          module: "Transfer",
          target_type: "Item transfer",
          target_id: String(transfer.transfer_id),
          target_name: transfer.transfer_code,
          actor_name: "System (administrator-requested classroom allocation)",
          created_at: now,
          details: JSON.stringify({
            from_department: store.department.department_name,
            from_room: store.building_name,
            to_department: classroomDepartment.department_name,
            to_room: first.room,
            item_count: group.length,
            item_detail_codes: group.map((move) => move.detailCode).join(", "),
            transfer_date: now.toISOString(),
            remarks,
          }),
        },
      });
    }

    const incompleteRooms = await tx.room.findMany({
      where: { room_id: { in: namedRooms.map((room) => room.room_id) }, item_detail: { none: {} } },
      select: { room_id: true, building_name: true },
    });
    if (incompleteRooms.length) throw new Error(`Verification failed: ${incompleteRooms.map((room) => room.building_name).join(", ")}`);

    const completed = { ...plan, completedAt: new Date().toISOString(), transfers: byRoom.size, backup };
    await writeFile(path.join(output, "completed.json"), JSON.stringify(completed, null, 2));
    return completed;
  }, { isolationLevel: "ReadCommitted", maxWait: 30_000, timeout: 300_000 });
  console.log(JSON.stringify(result, null, 2));
} finally {
  await prisma.$disconnect();
}
