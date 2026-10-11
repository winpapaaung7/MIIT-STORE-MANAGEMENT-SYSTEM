import "dotenv/config";
import mysql, { type Connection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";

type Row = Record<string, any>;
type DbOptions = { host: string; port: number; user: string; password: string };

const sourceDatabase = "inventory_management";
const destinationDatabase = "miit_store_dev_seed";
const apply = process.argv.includes("--apply");

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");

const connectionOptions = (url: URL): DbOptions => ({
  host: url.hostname,
  port: Number(url.port || 3306),
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
});

const baseUrl = new URL(databaseUrl);
const options = connectionOptions(baseUrl);
const key = (...values: unknown[]) => values.map((value) => value === null || value === undefined ? "∅" : String(value)).join("\u0001");
const dateKey = (value: unknown) => value instanceof Date ? value.toISOString() : String(value ?? "");
const omit = (row: Row, ...columns: string[]) => Object.fromEntries(Object.entries(row).filter(([column, value]) => !columns.includes(column) && value !== undefined));

async function rows(connection: Connection, table: string): Promise<Row[]> {
  const [result] = await connection.query<RowDataPacket[]>(`SELECT * FROM \`${table}\``);
  return result as Row[];
}

async function insert(connection: Connection, table: string, row: Row): Promise<number> {
  const data = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined));
  const columns = Object.keys(data);
  const [result] = await connection.query<ResultSetHeader>(
    `INSERT INTO \`${table}\` (${columns.map((column) => `\`${column}\``).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    columns.map((column) => data[column]),
  );
  return result.insertId;
}

function mapBy<T extends Row>(records: T[], makeKey: (record: T) => string) {
  return new Map(records.map((record) => [makeKey(record), record]));
}

async function main() {
  const source = await mysql.createConnection({ ...options, database: sourceDatabase });
  const destination = await mysql.createConnection({ ...options, database: destinationDatabase });
  const totals: Record<string, number> = {};
  const skipped: string[] = [];
  const add = (name: string, count = 1) => { totals[name] = (totals[name] ?? 0) + count; };

  try {
    const [sourceRoles, sourceYears, sourceCategories, sourceDepartments, sourceRooms, sourceSemesters, sourceStudents, sourceUsers, sourceItems, sourceDetails, sourceQrs, sourceRentals, sourceTransfers, sourceTransferItems, sourceLogs] = await Promise.all([
      rows(source, "role"), rows(source, "budget_year"), rows(source, "category"), rows(source, "department"), rows(source, "room"), rows(source, "semester"), rows(source, "student"), rows(source, "users"), rows(source, "item"), rows(source, "item_detail"), rows(source, "qr_code"), rows(source, "laptop_rental"), rows(source, "transfer"), rows(source, "transfer_item"), rows(source, "activity_log"),
    ]);

    const [destRoles, destYears, destCategories, destDepartments, destRooms, destSemesters, destStudents, destUsers, destItems, destDetails, destQrs, destTransfers, destTransferItems, destLogs] = await Promise.all([
      rows(destination, "role"), rows(destination, "budget_year"), rows(destination, "category"), rows(destination, "department"), rows(destination, "room"), rows(destination, "semester"), rows(destination, "student"), rows(destination, "users"), rows(destination, "item"), rows(destination, "item_detail"), rows(destination, "qr_code"), rows(destination, "transfer"), rows(destination, "transfer_item"), rows(destination, "activity_log"),
    ]);

    if (!apply) {
      console.log("Dry run only. No data was changed.");
      console.log(`Source: ${sourceItems.length} items, ${sourceDetails.length} item details, ${sourceRentals.length} rentals, ${sourceTransfers.length} transfers.`);
      console.log(`Destination: ${destItems.length} items, ${destDetails.length} item details, ${destTransfers.length} transfers.`);
      console.log("Run with --apply to merge non-duplicate old records.");
      return;
    }

    await destination.beginTransaction();

    const roleMap = new Map<number, number>();
    const roleByKey = mapBy(destRoles, (row) => key(row.role_code ?? "", row.role_name));
    for (const row of sourceRoles) {
      let target = roleByKey.get(key(row.role_code ?? "", row.role_name)) ?? destRoles.find((candidate) => candidate.role_name === row.role_name || (row.role_code && candidate.role_code === row.role_code));
      if (!target) {
        const roleId = await insert(destination, "role", omit(row, "role_id"));
        target = { ...row, role_id: roleId };
        destRoles.push(target);
        roleByKey.set(key(target.role_code ?? "", target.role_name), target);
        add("roles");
      }
      roleMap.set(row.role_id, target.role_id);
    }

    const yearMap = new Map<number, number>();
    const yearByName = mapBy(destYears, (row) => key(row.year_name));
    for (const row of sourceYears) {
      let target = yearByName.get(key(row.year_name));
      if (!target) {
        const id = await insert(destination, "budget_year", omit(row, "budget_year_id"));
        target = { ...row, budget_year_id: id };
        destYears.push(target);
        yearByName.set(key(row.year_name), target);
        add("academic years");
      }
      yearMap.set(row.budget_year_id, target.budget_year_id);
    }

    const categoryMap = new Map<number, number>();
    const categoryByName = mapBy(destCategories, (row) => key(row.category_name));
    for (const row of sourceCategories) {
      let target = categoryByName.get(key(row.category_name));
      if (!target) {
        const id = await insert(destination, "category", omit(row, "category_id"));
        target = { ...row, category_id: id };
        destCategories.push(target);
        categoryByName.set(key(row.category_name), target);
        add("categories");
      }
      categoryMap.set(row.category_id, target.category_id);
    }

    const departmentMap = new Map<number, number>();
    const departmentByCode = mapBy(destDepartments, (row) => key(row.department_code));
    for (const row of sourceDepartments) {
      let target = departmentByCode.get(key(row.department_code));
      if (!target) {
        const id = await insert(destination, "department", omit(row, "department_id"));
        target = { ...row, department_id: id };
        destDepartments.push(target);
        departmentByCode.set(key(row.department_code), target);
        add("departments");
      }
      departmentMap.set(row.department_id, target.department_id);
    }

    const roomMap = new Map<number, number>();
    const roomByLocation = mapBy(destRooms, (row) => key(row.department_id, row.building_name));
    for (const row of sourceRooms) {
      const departmentId = departmentMap.get(row.department_id);
      if (!departmentId) { skipped.push(`room ${row.room_id}: department is unavailable`); continue; }
      let target = roomByLocation.get(key(departmentId, row.building_name));
      if (!target) {
        const id = await insert(destination, "room", { ...omit(row, "room_id", "department_id"), department_id: departmentId });
        target = { ...row, room_id: id, department_id: departmentId };
        destRooms.push(target);
        roomByLocation.set(key(departmentId, row.building_name), target);
        add("rooms");
      }
      roomMap.set(row.room_id, target.room_id);
    }

    const semesterMap = new Map<number, number>();
    const semesterByName = mapBy(destSemesters, (row) => key(row.academic_year, row.semester_name));
    for (const row of sourceSemesters) {
      let target = semesterByName.get(key(row.academic_year, row.semester_name));
      if (!target) {
        const id = await insert(destination, "semester", { ...omit(row, "semester_id", "budget_year_id"), budget_year_id: row.budget_year_id ? yearMap.get(row.budget_year_id) ?? null : null });
        target = { ...row, semester_id: id, budget_year_id: row.budget_year_id ? yearMap.get(row.budget_year_id) ?? null : null };
        destSemesters.push(target);
        semesterByName.set(key(target.academic_year, target.semester_name), target);
        add("semesters");
      }
      semesterMap.set(row.semester_id, target.semester_id);
    }

    const studentMap = new Map<number, number>();
    const studentByEmail = mapBy(destStudents.filter((row) => row.email), (row) => key(row.email));
    const studentByRoll = mapBy(destStudents.filter((row) => row.roll_number), (row) => key(row.roll_number));
    for (const row of sourceStudents) {
      let target = row.email ? studentByEmail.get(key(row.email)) : undefined;
      target ??= row.roll_number ? studentByRoll.get(key(row.roll_number)) : undefined;
      target ??= destStudents.find((candidate) => candidate.student_id === row.student_id && candidate.student_name === row.student_name && candidate.batch === row.batch);
      if (!target) {
        const id = await insert(destination, "student", omit(row, "student_id"));
        target = { ...row, student_id: id };
        destStudents.push(target);
        if (target.email) studentByEmail.set(key(target.email), target);
        if (target.roll_number) studentByRoll.set(key(target.roll_number), target);
        add("students");
      }
      studentMap.set(row.student_id, target.student_id);
    }

    const userMap = new Map<number, number>();
    const userByEmail = mapBy(destUsers, (row) => key(row.email));
    const userByUsername = mapBy(destUsers, (row) => key(row.username));
    const sourceUsersToAssign = [] as Row[];
    for (const row of sourceUsers) {
      let target = userByEmail.get(key(row.email)) ?? userByUsername.get(key(row.username));
      if (!target) {
        const roleId = roleMap.get(row.role_id);
        if (!roleId) { skipped.push(`user ${row.email}: role is unavailable`); continue; }
        const id = await insert(destination, "users", {
          ...omit(row, "user_id", "role_id", "department_id", "department_head_of_id"),
          role_id: roleId,
          department_id: row.department_id ? departmentMap.get(row.department_id) ?? null : null,
          department_head_of_id: null,
        });
        target = { ...row, user_id: id };
        destUsers.push(target);
        userByEmail.set(key(target.email), target);
        userByUsername.set(key(target.username), target);
        add("users");
      }
      userMap.set(row.user_id, target.user_id);
      sourceUsersToAssign.push(row);
    }
    for (const row of sourceUsersToAssign) {
      if (!row.department_head_of_id) continue;
      const targetUserId = userMap.get(row.user_id);
      const targetDepartmentId = departmentMap.get(row.department_head_of_id);
      if (!targetUserId || !targetDepartmentId) continue;
      const [existing] = await destination.query<RowDataPacket[]>("SELECT user_id FROM users WHERE department_head_of_id = ?", [targetDepartmentId]);
      if (!existing.length) await destination.query("UPDATE users SET department_head_of_id = ? WHERE user_id = ?", [targetDepartmentId, targetUserId]);
    }

    const itemMap = new Map<string, string>();
    const itemByCode = mapBy(destItems, (row) => key(row.item_code));
    const itemById = mapBy(destItems, (row) => key(row.item_id));
    for (const row of sourceItems) {
      let target = itemByCode.get(key(row.item_code));
      if (!target && itemById.has(key(row.item_id))) {
        skipped.push(`item ${row.item_code}: item ID ${row.item_id} is used by a different item`);
        continue;
      }
      if (!target) {
        const categoryId = categoryMap.get(row.category_id);
        if (!categoryId) { skipped.push(`item ${row.item_code}: category is unavailable`); continue; }
        await insert(destination, "item", { ...row, category_id: categoryId });
        target = { ...row, category_id: categoryId };
        destItems.push(target);
        itemByCode.set(key(target.item_code), target);
        itemById.set(key(target.item_id), target);
        add("items");
      }
      itemMap.set(row.item_id, target.item_id);
    }

    const detailMap = new Map<number, number>();
    const detailByCode = mapBy(destDetails, (row) => key(row.detail_code));
    for (const row of sourceDetails) {
      let target = detailByCode.get(key(row.detail_code));
      if (!target) {
        const itemId = itemMap.get(row.item_id);
        const yearId = yearMap.get(row.budget_year_id);
        if (!itemId || !yearId) { skipped.push(`item detail ${row.detail_code}: item or academic year is unavailable`); continue; }
        const id = await insert(destination, "item_detail", {
          ...omit(row, "item_detail_id", "item_id", "budget_year_id", "current_department_id", "current_room_id"),
          item_id: itemId,
          budget_year_id: yearId,
          current_department_id: row.current_department_id ? departmentMap.get(row.current_department_id) ?? null : null,
          current_room_id: row.current_room_id ? roomMap.get(row.current_room_id) ?? null : null,
        });
        target = { ...row, item_detail_id: id };
        destDetails.push(target);
        detailByCode.set(key(target.detail_code), target);
        add("item details");
      }
      detailMap.set(row.item_detail_id, target.item_detail_id);
    }

    const qrByCode = mapBy(destQrs, (row) => key(row.qr_code_id));
    for (const row of sourceQrs) {
      if (qrByCode.has(key(row.qr_code_id))) continue;
      const detailId = detailMap.get(row.item_detail_id);
      if (!detailId) { skipped.push(`QR ${row.qr_code_id}: item detail is unavailable`); continue; }
      await insert(destination, "qr_code", { ...row, item_detail_id: detailId });
      qrByCode.set(key(row.qr_code_id), row);
      add("QR codes");
    }

    for (const row of sourceRentals) {
      const detailId = detailMap.get(row.item_detail_id);
      const semesterId = semesterMap.get(row.semester_id);
      const issuedBy = userMap.get(row.issued_by);
      if (!detailId || !semesterId || !issuedBy) { skipped.push(`rental ${row.rental_id}: related record is unavailable`); continue; }
      await insert(destination, "laptop_rental", {
        ...omit(row, "rental_id", "student_id", "teacher_user_id", "item_detail_id", "semester_id", "issued_by"),
        student_id: row.student_id ? studentMap.get(row.student_id) ?? null : null,
        teacher_user_id: row.teacher_user_id ? userMap.get(row.teacher_user_id) ?? null : null,
        item_detail_id: detailId,
        semester_id: semesterId,
        issued_by: issuedBy,
      });
      add("rentals");
    }

    const transferMap = new Map<number, number>();
    const transferByCode = mapBy(destTransfers, (row) => key(row.transfer_code));
    for (const row of sourceTransfers) {
      let target = transferByCode.get(key(row.transfer_code));
      if (!target) {
        const fromDepartment = departmentMap.get(row.from_department_id);
        const toDepartment = departmentMap.get(row.to_department_id);
        const initiatedBy = userMap.get(row.initiated_by);
        if (!fromDepartment || !toDepartment || !initiatedBy) { skipped.push(`transfer ${row.transfer_code}: related record is unavailable`); continue; }
        const id = await insert(destination, "transfer", {
          ...omit(row, "transfer_id", "from_department_id", "to_department_id", "from_room_id", "to_room_id", "initiated_by", "received_by"),
          from_department_id: fromDepartment,
          to_department_id: toDepartment,
          from_room_id: row.from_room_id ? roomMap.get(row.from_room_id) ?? null : null,
          to_room_id: row.to_room_id ? roomMap.get(row.to_room_id) ?? null : null,
          initiated_by: initiatedBy,
          received_by: row.received_by ? userMap.get(row.received_by) ?? null : null,
        });
        target = { ...row, transfer_id: id };
        destTransfers.push(target);
        transferByCode.set(key(target.transfer_code), target);
        add("transfers");
      }
      transferMap.set(row.transfer_id, target.transfer_id);
    }

    const existingTransferItems = new Set(destTransferItems.map((row) => key(row.transfer_id, row.item_detail_id)));
    for (const row of sourceTransferItems) {
      const transferId = transferMap.get(row.transfer_id);
      const detailId = detailMap.get(row.item_detail_id);
      if (!transferId || !detailId) { skipped.push(`transfer item ${row.transfer_item_id}: related record is unavailable`); continue; }
      if (existingTransferItems.has(key(transferId, detailId))) continue;
      await insert(destination, "transfer_item", { ...omit(row, "transfer_item_id", "transfer_id", "item_detail_id"), transfer_id: transferId, item_detail_id: detailId });
      existingTransferItems.add(key(transferId, detailId));
      add("transfer items");
    }

    const logSignature = (row: Row) => key(row.action, row.module, row.target_type, row.target_id, row.target_name, row.actor_name, row.details, dateKey(row.created_at));
    const existingLogs = new Set(destLogs.map(logSignature));
    for (const row of sourceLogs) {
      if (existingLogs.has(logSignature(row))) continue;
      await insert(destination, "activity_log", omit(row, "activity_log_id"));
      existingLogs.add(logSignature(row));
      add("activity logs");
    }

    await destination.commit();
    console.log("Merged non-duplicate old data into the dev seed database.");
    for (const [name, count] of Object.entries(totals)) console.log(`${name}: ${count}`);
    console.log(`Skipped records: ${skipped.length}`);
    for (const message of skipped.slice(0, 20)) console.log(`- ${message}`);
  } catch (error) {
    await destination.rollback();
    throw error;
  } finally {
    await source.end();
    await destination.end();
  }
}

await main();
