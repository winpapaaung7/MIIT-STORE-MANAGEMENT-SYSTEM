import "dotenv/config";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/prisma/client.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(databaseUrl) });
const apply = process.argv.includes("--apply");

type RoomSummary = {
  roomId: number;
  room: string;
  total: number;
  inUseBefore: number;
  targetInUse: number;
  updated: number;
  inUseAfter: number;
};

try {
  const result = await prisma.$transaction(async (tx) => {
    const rooms = await tx.room.findMany({
      select: { room_id: true, building_name: true },
      orderBy: { room_id: "asc" },
    });

    const summaries: RoomSummary[] = [];
    for (const room of rooms) {
      const details = await tx.item_detail.findMany({
        where: { current_room_id: room.room_id },
        select: { item_detail_id: true, detail_code: true, status: true },
        orderBy: { detail_code: "asc" },
      });
      if (!details.length) continue;

      const inUseBefore = details.filter((detail) => detail.status === "In Use").length;
      const targetInUse = Math.floor(details.length / 2);
      const selected = details
        .filter((detail) => detail.status === "Available")
        .slice(0, Math.max(0, targetInUse - inUseBefore));

      if (apply && selected.length) {
        const updated = await tx.item_detail.updateMany({
          where: {
            item_detail_id: { in: selected.map((detail) => detail.item_detail_id) },
            current_room_id: room.room_id,
            status: "Available",
          },
          data: { status: "In Use" },
        });
        if (updated.count !== selected.length) {
          throw new Error(`Room ${room.room_id} changed while its item statuses were being updated.`);
        }
      }

      summaries.push({
        roomId: room.room_id,
        room: room.building_name ?? "Room number not assigned",
        total: details.length,
        inUseBefore,
        targetInUse,
        updated: selected.length,
        inUseAfter: inUseBefore + selected.length,
      });
    }

    return summaries;
  }, { isolationLevel: "ReadCommitted", maxWait: 30_000, timeout: 300_000 });

  console.log(JSON.stringify({ applied: apply, rooms: result, updated: result.reduce((sum, room) => sum + room.updated, 0) }, null, 2));
} finally {
  await prisma.$disconnect();
}
