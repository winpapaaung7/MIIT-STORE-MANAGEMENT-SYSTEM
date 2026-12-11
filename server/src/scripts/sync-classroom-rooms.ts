import "dotenv/config";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../generated/prisma/client.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(databaseUrl) });
const roomNumbers = ["201", "202", "203", "204", "208", "209", "210", "211", "301", "302", "303", "304", "314", "315"];

try {
  const result = await prisma.$transaction(async (tx) => {
    const departments = await tx.department.findMany({ where: { department_name: "Classroom" } });
    if (departments.length !== 1) throw new Error("Expected exactly one Classroom department.");
    const departmentId = departments[0].department_id;
    const existing = await tx.room.findMany({ where: { department_id: departmentId } });
    const missing = roomNumbers.filter((number) => !existing.some((room) => room.building_name === number));
    if (missing.length) {
      await tx.room.createMany({ data: missing.map((number) => ({ department_id: departmentId, building_name: number, status: true })) });
      await tx.activity_log.create({ data: { action: "created", module: "Department", target_type: "Classroom rooms", target_name: "Classroom", actor_name: "System", details: JSON.stringify({ roomsAdded: missing }) } });
    }
    const rooms = await tx.room.findMany({ where: { department_id: departmentId }, orderBy: { building_name: "asc" }, select: { room_id: true, building_name: true, status: true } });
    return { added: missing, rooms };
  });
  console.log(JSON.stringify(result, null, 2));
} finally {
  await prisma.$disconnect();
}
