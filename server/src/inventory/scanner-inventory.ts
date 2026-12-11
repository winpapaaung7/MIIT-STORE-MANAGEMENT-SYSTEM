import type { Prisma, PrismaClient } from "../generated/prisma/client.js";

const scannerAccessoryFields = {
  item_detail_id: true,
  detail_code: true,
  status: true,
  item: { select: { item_name: true, category: { select: { category_name: true } } } },
  department: { select: { department_name: true } },
  room: { select: { building_name: true, department: { select: { department_name: true } } } },
} as const;

function scannerAccessory(detail: Prisma.item_detailGetPayload<{ select: typeof scannerAccessoryFields }>) {
  return {
    item_detail_id: detail.item_detail_id,
    id: detail.detail_code,
    item_name: detail.item.item_name,
    category_name: detail.item.category.category_name,
    status: detail.status,
    department: detail.department?.department_name ?? detail.room?.department.department_name ?? "Store",
    room: detail.room?.building_name ?? "",
  };
}

export async function exportScannerInventory(prisma: PrismaClient) {
  const generatedAt = new Date().toISOString();
  const details = await prisma.item_detail.findMany({
    select: {
      ...scannerAccessoryFields,
      qr_code: { where: { is_active: true }, select: { qr_code_id: true } },
    },
  });
  const entries = new Map(details.map((detail) => [detail.detail_code, scannerAccessory(detail)] as const));
  for (const detail of details) {
    const accessory = entries.get(detail.detail_code)!;
    for (const qr of detail.qr_code) {
      if (!entries.has(qr.qr_code_id)) entries.set(qr.qr_code_id, accessory);
    }
  }
  return { version: 1, generated_at: generatedAt, accessories: Object.fromEntries(entries) };
}

export async function findScannerAccessory(prisma: PrismaClient, detailCode: string) {
  const detail = await prisma.item_detail.findUnique({
    select: scannerAccessoryFields,
    where: { detail_code: detailCode },
  }) ?? await prisma.item_detail.findFirst({
    select: scannerAccessoryFields,
    where: { qr_code: { some: { qr_code_id: detailCode, is_active: true } } },
  });
  return detail ? scannerAccessory(detail) : null;
}
