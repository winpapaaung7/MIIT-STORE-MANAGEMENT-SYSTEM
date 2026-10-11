import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/prisma/client.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(databaseUrl) });
const apply = process.argv.includes("--apply");
const output = path.resolve("../reports/empty-department-allocation-2026-10-07");
const remarks = "System allocation requested by administrator: baseline inventory for previously empty departments.";
const activeRentalStatuses = ["pending", "approved", "active", "issued"];

type Profile = "office" | "faculty" | "laboratory";
type PlannedMove = {
  itemDetailId: number;
  detailCode: string;
  itemId: string;
  roomId: number;
  departmentId: number;
  room: string;
  department: string;
};

// Baselines intentionally avoid laptop/rental inventory. They use only
// available, non-rented stock from Storage and are small enough to be useful
// without exhausting the central store.
const bundles: Record<Profile, Record<string, number>> = {
  office: {
    "0001": 1, // ceiling fan
    "0002": 1, // air conditioner
    "0003": 1, // dry waste bin
    "0005": 1, // plastic waste bin
    "0007": 1, // white board
    "0010": 2, // visitor chairs
    "0011": 1, // office chair
    "0015": 1, // training table
    "0017": 1, // storage cabinet
  },
  faculty: {
    "0001": 1,
    "0002": 1,
    "0003": 1,
    "0005": 1,
    "0007": 1,
    "0008": 6, // classroom chairs
    "0011": 1,
    "0015": 1,
    "0017": 1,
  },
  laboratory: {
    "0001": 1,
    "0002": 1,
    "0003": 1,
    "0005": 1,
    "0007": 1,
    "0008": 8,
    "0013": 1, // projector screen
    "0014": 1, // projector
    "0015": 2,
    "0017": 1,
  },
};

function profileFor(departmentName: string): Profile {
  const name = departmentName.toLowerCase();
  if (/(laboratory|\blab\b|robotics|arduino|electric|digital design|computer lab)/.test(name)) return "laboratory";
  if (name.includes("faculty")) return "faculty";
  return "office";
}

try {
  const result = await prisma.$transaction(async (tx) => {
    const [rooms, departments, admin] = await Promise.all([
      tx.room.findMany({ include: { department: true }, orderBy: { room_id: "asc" } }),
      tx.department.findMany({ include: { _count: { select: { item_detail: true } } }, orderBy: { department_id: "asc" } }),
      apply ? tx.users.findFirst({ where: { status: "Active", role: { role_code: "ADMIN" } }, select: { user_id: true } }) : null,
    ]);
    if (apply && !admin) throw new Error("No active administrator is available for transfer attribution");

    const store = rooms.find((room) =>
      /^(store|storage)$/i.test(room.department.department_name.trim()) &&
      /^(store|storage)$/i.test(room.building_name?.trim() ?? ""),
    );
    if (!store) throw new Error("Store room not found");

    const zeroDepartments = departments.filter((department) =>
      department.department_name.trim().toLowerCase() !== "store" &&
      department._count.item_detail === 0,
    );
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

    const moves: PlannedMove[] = [];
    const skipped: { departmentId: number; department: string; reason: string }[] = [];
    for (const department of zeroDepartments) {
      const destinations = rooms.filter((room) => room.department_id === department.department_id && room.status);
      if (!destinations.length) {
        skipped.push({ departmentId: department.department_id, department: department.department_name, reason: "No active room is configured" });
        continue;
      }
      const profile = profileFor(department.department_name);
      for (const destination of destinations) {
        for (const [itemId, quantity] of Object.entries(bundles[profile])) {
          const stock = stockByItem.get(itemId) ?? [];
          if (stock.length < quantity) throw new Error(`Insufficient Storage stock for ${department.department_name}: item ${itemId}`);
          for (const detail of stock.splice(0, quantity)) {
            moves.push({
              itemDetailId: detail.item_detail_id,
              detailCode: detail.detail_code,
              itemId,
              roomId: destination.room_id,
              departmentId: destination.department_id,
              room: destination.building_name ?? "Room number not assigned",
              department: department.department_name,
            });
          }
        }
      }
    }

    const plan = {
      generatedAt: new Date().toISOString(),
      apply,
      store: { departmentId: store.department_id, roomId: store.room_id },
      zeroInventoryDepartments: zeroDepartments.map((department) => ({ id: department.department_id, name: department.department_name })),
      destinationRooms: [...new Set(moves.map((move) => move.roomId))].length,
      plannedItems: moves.length,
      movedByDepartment: [...new Map(moves.map((move) => [move.departmentId, move.department])).entries()].map(([id, name]) => ({ departmentId: id, department: name, itemCount: moves.filter((move) => move.departmentId === id).length })),
      skipped,
    };
    await mkdir(output, { recursive: true });
    await writeFile(path.join(output, "allocation-plan.json"), JSON.stringify({ ...plan, moves }, null, 2));

    if (!apply) return plan;

    const backupFolder = path.join(tmpdir(), "miit-inventory-backups");
    await mkdir(backupFolder, { recursive: true });
    const backup = path.join(backupFolder, `empty-department-allocation-${Date.now()}.json`);
    await writeFile(backup, JSON.stringify({ store, moves, plan }, null, 2), { flag: "wx" });

    const groups = new Map<number, PlannedMove[]>();
    for (const move of moves) groups.set(move.roomId, [...(groups.get(move.roomId) ?? []), move]);
    const now = new Date();
    for (const group of groups.values()) {
      const first = group[0];
      const transfer = await tx.transfer.create({
        data: {
          transfer_code: `TRF-20261007-${randomUUID().slice(0, 8)}`,
          from_department_id: store.department_id,
          from_room_id: store.room_id,
          to_department_id: first.departmentId,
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
        data: { current_department_id: first.departmentId, current_room_id: first.roomId },
      });
      if (updated.count !== group.length) throw new Error(`Storage changed while preparing transfer ${transfer.transfer_code}`);
      await tx.activity_log.create({
        data: {
          action: "transferred",
          module: "Transfer",
          target_type: "Item transfer",
          target_id: String(transfer.transfer_id),
          target_name: transfer.transfer_code,
          actor_name: "System (administrator-requested allocation)",
          created_at: now,
          details: JSON.stringify({
            from_department: store.department.department_name,
            from_room: store.building_name,
            to_department: first.department,
            to_room: first.room,
            item_count: group.length,
            item_detail_codes: group.map((move) => move.detailCode).join(", "),
            transfer_date: now.toISOString(),
            remarks,
          }),
        },
      });
    }

    const populatedDepartmentIds = [...new Set(moves.map((move) => move.departmentId))];
    const stillEmpty = await tx.department.findMany({
      where: { department_id: { in: populatedDepartmentIds }, item_detail: { none: {} } },
      select: { department_id: true, department_name: true },
    });
    if (stillEmpty.length) throw new Error(`Verification failed: ${stillEmpty.map((department) => department.department_name).join(", ")}`);

    const completed = { ...plan, completedAt: new Date().toISOString(), transfers: groups.size, backup };
    await writeFile(path.join(output, "completed.json"), JSON.stringify(completed, null, 2));
    return completed;
  }, { isolationLevel: "ReadCommitted", maxWait: 30_000, timeout: 300_000 });
  console.log(JSON.stringify(result, null, 2));
} finally {
  await prisma.$disconnect();
}
