import { API_BASE_URL } from "@/lib/api";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "@/auth/AuthContext";

import {
  departmentRoomMap,
  emptyNewAccessoryForm,
  monthNames,
  NONE_FILTER,
  statusClasses,
} from "@/screens/AccessoryDetails/accessoryData";
import {
  formatDate,
  isNoneFilter,
} from "@/screens/AccessoryDetails/accessoryUtils";
import {
  type AccessoryItem,
  type AccessoryStatus,
  type ActiveAccessoryAction,
  type Department,
  type FilterChoice,
  type NewAccessoryForm,
  type SearchType,
  type TableAction,
  type ToolbarAction,
} from "@/screens/AccessoryDetails/types";
import { type ItemSubmitPayload } from "@/components/modals/ItemModal";

function buildDepartmentRoomMap(items: AccessoryItem[]) {
  const map = Object.keys(departmentRoomMap).reduce(
    (result, department) => ({
      ...result,
      [department]: new Set<string>(),
    }),
    {} as Record<Department, Set<string>>,
  );

  for (const item of items) {
    if (!map[item.department]) {
      map[item.department] = new Set();
    }

    if (item.room) {
      map[item.department].add(item.room);
    }
  }

  for (const [department, rooms] of Object.entries(departmentRoomMap)) {
    const departmentKey = department as Department;

    if (!map[departmentKey] || map[departmentKey].size === 0) {
      map[departmentKey] = new Set(rooms);
    }
  }

  return Object.fromEntries(
    Object.entries(map).map(([department, rooms]) => [
      department,
      Array.from(rooms) as readonly string[],
    ]),
  ) as unknown as Record<Department, readonly string[]>;
}

function findDepartmentForRoom(
  room: string,
  roomMap: Record<Department, readonly string[]>,
) {
  return Object.entries(roomMap).find(([, rooms]) => rooms.includes(room))?.[0];
}



interface ApiAccessoryDetail {
  id: string;
  item_detail_id: number;
  item_name: string;
  category_name: string;
  status: string;
  department: string;
  room: string;
  academic_year: string;
  registered_date: string;
  created_at: string;
  remark: string;
  borrower_name?: string | null;
  borrower_id?: string | null;
}

interface AccessoryDetailsResponse {
  ok: boolean;
  pagination: { totalPages: number; total: number };
  items: ApiAccessoryDetail[];
  message?: string;
}

interface AccessoryLookupResponse {
  ok: boolean;
  accessory: ApiAccessoryDetail;
  message?: string;
}

interface CategoryApiResponse {
  ok: boolean;
  categories: { category_id: number; category_name: string }[];
  message?: string;
}

interface ItemFilterOptionsResponse {
  ok: boolean;
  items: { name: string; category: string }[];
  message?: string;
}

interface AcademicYearsResponse {
  ok: boolean;
  years: { year_name: string }[];
  message?: string;
}

interface DepartmentApiResponse {
  ok: boolean;
  departments: {
    id: number;
    department_id: number;
    department: string;
    classroom: string;
    status: "Available" | "Closed" | "Unassigned";
    has_room: boolean;
  }[];
  message?: string;
}

interface TransferRequestPayload {
  fromDepartment: string;
  fromRoom: string;
  toDepartment: string;
  toRoom: string;
  itemName: string;
  itemDetailIds: string[];
  transferDate: string;
  remarks?: string | null;
}

export function useAccessoryDetails({ departmentName }: { departmentName?: string } = {}) {
  const { accessToken, loading: authLoading, user } = useAuth();
  const authHeaders = { Authorization: `Bearer ${accessToken ?? ""}` };
  const [searchParams] = useSearchParams();
  const initialCategory = searchParams.get("category");
  const initialItemName = searchParams.get("itemName") ?? searchParams.get("item");
  const initialDepartment = departmentName ?? searchParams.get("department");
  const initialRoom = searchParams.get("room");
  const insertFileInputRef = useRef<HTMLInputElement | null>(null);
  const [accessoryItems, setAccessoryItems] = useState<AccessoryItem[]>([]);
  const [page, setPage] = useState(1);
  const [listLoading, setListLoading] = useState(false);
  const [listComplete, setListComplete] = useState(false);
  const listController = useRef<AbortController | null>(null);
  const savedEdits = useRef(new Map<string, { status: AccessoryStatus; remark: string }>());
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [departmentRoomMapState, setDepartmentRoomMapState] =
    useState<Record<Department, readonly string[]>>(departmentRoomMap);
  const [serverDepartments, setServerDepartments] = useState<Department[]>(
    Object.keys(departmentRoomMap) as Department[],
  );
  const [serverDepartmentRoomMap, setServerDepartmentRoomMap] =
    useState<Record<Department, readonly string[]>>(departmentRoomMap);
  const [serverDepartmentIds, setServerDepartmentIds] = useState<
    Record<string, number>
  >({});
  const [serverRoomIds, setServerRoomIds] = useState<Record<string, number>>(
    {},
  );
  const [categories, setCategories] = useState<string[]>([]);
  const [serverItemOptions, setServerItemOptions] = useState<
    { name: string; category: string }[]
  >([]);
  const [academicYears, setAcademicYears] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchType, setSearchType] = useState<SearchType>("general");
  const [selectedCategory, setSelectedCategory] =
    useState<FilterChoice>(initialCategory);
  const [selectedItemName, setSelectedItemName] =
    useState<FilterChoice>(initialItemName);
  const [selectedDepartment, setSelectedDepartment] =
    useState<FilterChoice>(initialDepartment);
  const [selectedRoom, setSelectedRoom] = useState<FilterChoice>(initialRoom);
  const [selectedAcademicYear, setSelectedAcademicYear] = useState<
    string | null
  >(null);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>();
  const [dateInput, setDateInput] = useState("");
  const [calendarViewDate, setCalendarViewDate] = useState(new Date());
  const [openActionId, setOpenActionId] = useState<string | null>(null);
  const [selectedQrItem, setSelectedQrItemState] =
    useState<AccessoryItem | null>(null);
  const [activeAction, setActiveAction] =
    useState<ActiveAccessoryAction | null>(null);
  const [toolbarAction, setToolbarAction] = useState<ToolbarAction | null>(
    null,
  );
  const [insertedFileName, setInsertedFileName] = useState("");
  const [newAccessory, setNewAccessory] = useState<NewAccessoryForm>(
    emptyNewAccessoryForm,
  );
  const [accessoryError, setAccessoryError] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchQuery), 300);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    setDepartmentRoomMapState(buildDepartmentRoomMap(accessoryItems));
  }, [accessoryItems]);

  // Keep the filters aligned with a location selected from the Departments
  // page (for example, /accessories?department=Faculty...&room=101).
  useEffect(() => {
    setSelectedDepartment(departmentName ?? initialDepartment);
    setSelectedRoom(initialRoom);
  }, [departmentName, initialDepartment, initialRoom]);

  // The room API is the source of truth, while item locations provide a safe
  // fallback during loading or after a newly completed transfer.
  const transferDepartmentRoomMap = useMemo(() => {
    const roomsByDepartment = new Map<string, Set<string>>();

    for (const [department, rooms] of Object.entries(serverDepartmentRoomMap)) {
      roomsByDepartment.set(department, new Set(rooms));
    }

    for (const item of accessoryItems) {
      if (!item.department || !item.room) continue;
      const rooms = roomsByDepartment.get(item.department) ?? new Set<string>();
      rooms.add(item.room);
      roomsByDepartment.set(item.department, rooms);
    }

    return Object.fromEntries(
      Array.from(roomsByDepartment, ([department, rooms]) => [
        department,
        Array.from(rooms),
      ]),
    ) as Record<Department, readonly string[]>;
  }, [accessoryItems, serverDepartmentRoomMap]);

  const transferDepartments = useMemo(
    () => Object.keys(transferDepartmentRoomMap) as Department[],
    [transferDepartmentRoomMap],
  );

  const rooms = useMemo(() => {
    const allRooms = Array.from(
      new Set([
        ...accessoryItems.map((item) => item.room),
        ...Object.values(serverDepartmentRoomMap).flat(),
      ]),
    );

    if (selectedDepartment && !isNoneFilter(selectedDepartment)) {
      return serverDepartmentRoomMap[selectedDepartment as Department] ?? [];
    }

    return allRooms;
  }, [accessoryItems, selectedDepartment, serverDepartmentRoomMap]);

  const departmentOptions = useMemo(() => {
    if (selectedRoom && !isNoneFilter(selectedRoom)) {
      return Array.from(
        new Set(
          [
            findDepartmentForRoom(selectedRoom, serverDepartmentRoomMap),
            ...accessoryItems
              .filter((item) => item.room === selectedRoom)
              .map((item) => item.department),
          ].filter(Boolean) as Department[],
        ),
      );
    }

    if (serverDepartments.length > 0) {
      return serverDepartments;
    }

    const departments = accessoryItems.map((item) => item.department);

    if (departments.length > 0) {
      return Array.from(new Set(departments)) as Department[];
    }

    return Object.keys(departmentRoomMapState) as Department[];
  }, [
    accessoryItems,
    departmentRoomMapState,
    selectedRoom,
    serverDepartments,
    serverDepartmentRoomMap,
  ]);

  const itemNames = useMemo(() => {
    const categoryItems =
      selectedCategory && !isNoneFilter(selectedCategory)
        ? serverItemOptions.filter((item) => item.category === selectedCategory)
        : serverItemOptions;

    return Array.from(
      new Set(categoryItems.map((item) => item.name)),
    );
  }, [selectedCategory, serverItemOptions]);

  const filteredAccessories = useMemo(() => {
    return accessoryItems.filter((item) => {
      const normalizedSearchQuery = searchQuery.trim().toLowerCase();
      const matchesSearch =
        normalizedSearchQuery.length === 0 ||
        (searchType === "id"
          ? item.id.toLowerCase().includes(normalizedSearchQuery)
          : searchType === "general"
            ? [
                item.id,
                item.itemName,
                item.subCategory,
                item.department,
                item.room,
                item.remark,
              ].some((value) =>
                value.toLowerCase().includes(normalizedSearchQuery),
              )
            : true);
      const matchesAcademicYear =
        !selectedAcademicYear || item.academicYear === selectedAcademicYear;
      const matchesDate =
        !selectedDate || item.registeredDate === formatDate(selectedDate);
      const matchesCategory =
        !selectedCategory ||
        (!isNoneFilter(selectedCategory) &&
          item.subCategory === selectedCategory);
      const matchesItemName =
        !selectedItemName ||
        (!isNoneFilter(selectedItemName) && item.itemName === selectedItemName);
      const matchesDepartment =
        !selectedDepartment ||
        (!isNoneFilter(selectedDepartment) &&
          item.department === selectedDepartment);
      const matchesRoom =
        !selectedRoom ||
        (!isNoneFilter(selectedRoom) && item.room === selectedRoom);

      return (
        matchesSearch &&
        matchesAcademicYear &&
        matchesDate &&
        matchesCategory &&
        matchesItemName &&
        matchesDepartment &&
        matchesRoom
      );
    });
  }, [
    accessoryItems,
    searchQuery,
    searchType,
    selectedAcademicYear,
    selectedCategory,
    selectedDate,
    selectedDepartment,
    selectedItemName,
    selectedRoom,
  ]);

  useEffect(() => {
    setPage((current) => Math.min(current, Math.max(1, Math.ceil(filteredAccessories.length / 50))));
  }, [filteredAccessories.length]);

  const hasActiveFilters =
    selectedCategory ||
    selectedItemName ||
    (!departmentName && selectedDepartment) ||
    selectedRoom ||
    selectedAcademicYear ||
    selectedDate;

  const resetFilters = () => {
    setSearchQuery("");
    setSearchType("general");
    setSelectedAcademicYear(null);
    setSelectedDate(undefined);
    setDateInput("");
    setSelectedCategory(null);
    setSelectedItemName(null);
    setSelectedDepartment(departmentName ?? null);
    setSelectedRoom(null);
  };

  const selectDepartment = (department: Department) => {
    setSelectedDepartment(department);
    const departmentRooms = serverDepartmentRoomMap[department] ?? [];

    // A one-room department has an unambiguous location, so keep the room
    // filter in sync automatically (Faculty of Computing -> 101). For
    // departments with multiple rooms, retain the department-wide result.
    setSelectedRoom(departmentRooms.length === 1 ? departmentRooms[0] : null);
  };

  const selectRoom = (room: FilterChoice) => {
    setSelectedRoom(room);

    if (room && !isNoneFilter(room)) {
      setSelectedDepartment(
        findDepartmentForRoom(room, serverDepartmentRoomMap) ?? null,
      );
      return;
    }

    setSelectedDepartment(null);
  };

  const selectCategory = (category: FilterChoice) => {
    setSelectedCategory(category);
    setSelectedItemName(null);
  };

  const selectSearchType = (type: SearchType) => {
    setSearchType(type);
    setSearchQuery("");
    setSelectedAcademicYear(null);
    setSelectedDate(undefined);
    setDateInput("");
  };

  const loadAccessoryDetails = async () => {
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    savedEdits.current.clear();
    setListLoading(true);
    setListComplete(false);
    setAccessoryError("");
    try {
      const params = new URLSearchParams({ page: "1", limit: "50" });
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      if (selectedCategory && !isNoneFilter(selectedCategory)) params.set("category", selectedCategory);
      if (selectedItemName && !isNoneFilter(selectedItemName)) params.set("itemName", selectedItemName);
      if (selectedDepartment && !isNoneFilter(selectedDepartment)) params.set("department", selectedDepartment);
      if (selectedRoom && !isNoneFilter(selectedRoom)) params.set("room", selectedRoom);
      if (selectedAcademicYear) params.set("academicYear", selectedAcademicYear);
      if (selectedDate) params.set("date", formatDate(selectedDate));
      const mapItem = (item: ApiAccessoryDetail): AccessoryItem => ({
          id: item.id,
          itemDetailId: item.item_detail_id,
          itemName: item.item_name,
          subCategory: item.category_name,
          status: item.status as AccessoryStatus,
          department: item.department as Department,
          room: item.room,
          academicYear: item.academic_year,
          registeredDate: item.registered_date,
          createdAt: item.created_at,
          remark: item.remark,
        });
      // Show the first small batch immediately. Continue in small batches so
      // transfer selection and CSV export retain the complete matching list.
      let nextPage = 1;
      let totalPages = 1;
      do {
        params.set("page", String(nextPage));
        const response = await fetch(`${API_BASE_URL}/api/item-details?${params}`, {
          headers: authHeaders, signal: controller.signal,
        });
        const data = (await response.json()) as AccessoryDetailsResponse;
        if (!response.ok || !data.ok) throw new Error(data.message ?? "Failed to load accessory details");
        if (controller.signal.aborted) return;
        const items = data.items.map(mapItem).map((item) => ({ ...item, ...savedEdits.current.get(item.id) }));
        if (nextPage === 1) {
          setAccessoryItems(items);
          setPage(1);
        } else {
          setAccessoryItems((current) => [...current, ...items]);
        }
        totalPages = data.pagination.totalPages;
        nextPage += 1;
      } while (nextPage <= totalPages);
      setListComplete(true);
      setAccessoryError("");
    } catch (error) {
      if (controller.signal.aborted) return;
      setAccessoryError(
        error instanceof Error
          ? error.message
          : "Failed to load accessory details",
      );
    } finally {
      if (!controller.signal.aborted) setListLoading(false);
    }
  };

  const loadItemFilterOptions = async () => {
    const response = await fetch(`${API_BASE_URL}/api/items/filter-options`, {
      headers: authHeaders,
    });
    const result = (await response.json()) as ItemFilterOptionsResponse;
    if (!response.ok || !result.ok) {
      throw new Error(result.message ?? "Failed to load item filter options");
    }
    setServerItemOptions(result.items);
  };

  const openQrModal = async (accessory: AccessoryItem) => {
    try {
      const response = await fetch(
        `${API_BASE_URL}/api/accessories/by-code/${encodeURIComponent(accessory.id)}`,
      );
      const data = (await response.json()) as AccessoryLookupResponse;

      if (!response.ok || !data.ok || !data.accessory) {
        throw new Error(data.message ?? "Failed to fetch QR code details");
      }

      const detail = data.accessory;

      setSelectedQrItemState({
        id: detail.id,
        itemDetailId: detail.item_detail_id,
        itemName: detail.item_name,
        subCategory: detail.category_name,
        status: detail.status as AccessoryStatus,
        department: detail.department as Department,
        room: detail.room,
        academicYear: detail.academic_year,
        registeredDate: detail.registered_date,
        createdAt: detail.created_at,
        remark: detail.remark,
        borrowerName: detail.borrower_name ?? undefined,
        borrowerId: detail.borrower_id ?? undefined,
        qrCode: detail.id,
      });
    } catch (error) {
      console.error(error);
      setSelectedQrItemState(accessory);
    }
  };

  useEffect(() => {
    // Department and room IDs are required to create a physical item.  Wait
    // until session restoration has completed so these protected requests do
    // not fail once and leave the modal with text-only fallback locations.
    if (authLoading || !accessToken) return;
    void loadAccessoryDetails();
    return () => listController.current?.abort();
  }, [accessToken, authLoading, debouncedSearch, selectedCategory, selectedItemName, selectedDepartment, selectedRoom, selectedAcademicYear, selectedDate]);

  useEffect(() => {
    if (authLoading || !accessToken) return;
    void loadItemFilterOptions().catch(() => {
      // Keep the filter empty until the server catalogue is available.
    });
  }, [accessToken, authLoading]);

  // The academic-year search menu must reflect years managed in Settings,
  // rather than the old static list bundled with the page.
  useEffect(() => {
    if (authLoading || !accessToken) return;
    let cancelled = false;

    void fetch(`${API_BASE_URL}/api/academic-years`, { headers: authHeaders })
      .then(async (response) => {
        const result = (await response.json()) as AcademicYearsResponse;
        if (!response.ok || !result.ok) throw new Error(result.message ?? "Failed to load academic years");
        if (!cancelled) setAcademicYears(result.years.map((year) => year.year_name));
      })
      .catch(() => {
        // Keep the menu empty until the server academic years are available.
      });

    return () => { cancelled = true; };
  }, [accessToken, authLoading]);

  // Keep the category filter aligned with the categories created on the
  // server, including categories that do not have an item yet.
  useEffect(() => {
    if (authLoading || !accessToken) return;
    let cancelled = false;

    void fetch(`${API_BASE_URL}/api/categories`, { headers: authHeaders })
      .then(async (response) => {
        const result = (await response.json()) as CategoryApiResponse;
        if (!response.ok || !result.ok) throw new Error(result.message ?? "Failed to load categories");
        if (!cancelled) setCategories(result.categories.map((category) => category.category_name));
      })
      .catch(() => {
        // The filter remains empty while the server categories are unavailable.
      });

    return () => { cancelled = true; };
  }, [accessToken, authLoading]);

  useEffect(() => {
    if (authLoading || !accessToken) return;

    const loadDepartments = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/departments?forTransfer=true`, { headers: authHeaders });
        const result = (await response.json()) as DepartmentApiResponse;

        if (!response.ok || !result.ok) {
          throw new Error(result.message ?? "Failed to load departments");
        }

        const roomsByDepartment = result.departments.reduce(
          (current, room) => {
            const departmentName = room.department as Department;

            if (!current[departmentName]) {
              current[departmentName] = new Set<string>();
            }

            // A real room may intentionally have no number. Preserve it as
            // a selectable transfer destination; only virtual rows have
            // has_room set to false.
            if (room.has_room) {
              current[departmentName].add(
                room.classroom || "Room number not assigned",
              );
            }

            return current;
          },
          {} as Record<Department, Set<string>>,
        );
        const nextDepartmentIds: Record<string, number> = {};
        const nextRoomIds: Record<string, number> = {};

        for (const room of result.departments) {
          nextDepartmentIds[room.department] = room.department_id;
          if (room.has_room) {
            nextRoomIds[`${room.department}\u0000${room.classroom || "Room number not assigned"}`] = room.id;
          }
        }

        setServerDepartments(
          Array.from(
            new Set(result.departments.map((room) => room.department)),
          ) as Department[],
        );

        setServerDepartmentRoomMap(
          Object.fromEntries(
            Object.entries(roomsByDepartment).map(([department, rooms]) => [
              department,
              Array.from(rooms) as readonly string[],
            ]),
          ) as unknown as Record<Department, readonly string[]>,
        );
        setServerDepartmentIds(nextDepartmentIds);
        setServerRoomIds(nextRoomIds);
      } catch {
        // Preserve local department room map if API fails.
      }
    };

    void loadDepartments();
  }, [accessToken, authLoading]);

  const handleTransfer = async (
    payload: TransferRequestPayload,
  ): Promise<{ ok: boolean; message?: string }> => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/transfers`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok || !data.ok) {
        return {
          ok: false,
          message: data.message ?? "Failed to complete transfer.",
        };
      }

      await Promise.all([loadAccessoryDetails(), loadItemFilterOptions()]);
      window.dispatchEvent(new Event("inventory-transfer-complete"));
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        message:
          error instanceof Error
            ? error.message
            : "Failed to complete transfer.",
      };
    }
  };

  const selectFilterDepartment = (department: FilterChoice) => {
    if (department && !isNoneFilter(department)) {
      selectDepartment(department as Department);
      return;
    }

    setSelectedDepartment(department);
    setSelectedRoom(null);
  };

  const openActionDialog = (type: TableAction, item: AccessoryItem) => {
    setActiveAction({ type, item });
    setOpenActionId(null);
  };

  const handleInsertFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    setInsertedFileName(file.name);
    setToolbarAction("insert");
    event.target.value = "";
  };

  const exportVisibleAccessories = () => {
    const headers: (keyof AccessoryItem)[] = [
      "id",
      "itemName",
      "subCategory",
      "status",
      "department",
      "room",
      "academicYear",
      "registeredDate",
      "createdAt",
      "remark",
    ];
    const escapeCsvValue = (value: string) =>
      `"${value.replaceAll('"', '""')}"`;
    const csvRows = [
      headers.join(","),
      ...filteredAccessories.map((item) =>
        headers.map((header) => escapeCsvValue(String(item[header]))).join(","),
      ),
    ];
    const blob = new Blob([csvRows.join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "accessories-details.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setToolbarAction("export");
  };

  const addAccessoryItem = async (payload: ItemSubmitPayload) => {
    const quantity = Math.max(1, payload.quantity);
    const itemName = payload.itemName.trim();
    const categoryName = payload.category.trim();

    if (
      !itemName ||
      !categoryName ||
      (!payload.departmentId || !payload.roomId)
    ) {
      setAccessoryError(
        "Choose a registered department and room before adding an item.",
      );
      return;
    }

    try {
      const response = await fetch(`${API_BASE_URL}/api/items`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          item_name: itemName,
          category_name: categoryName,
          category_id: payload.categoryId,
          quantity,
          department_id: payload.departmentId,
          room_id: payload.roomId,
          status: payload.status,
          remark: payload.remark,
          image_data: payload.image || null,
        }),
      });
      const data = await response.json();

      if (!response.ok || !data.ok) {
        throw new Error(data.message ?? "Failed to create accessory items");
      }

      await Promise.all([loadAccessoryDetails(), loadItemFilterOptions()]);
      setNewAccessory({
        ...emptyNewAccessoryForm,
        department: payload.department as Department,
        room: payload.room,
        registeredDate: formatDate(new Date()),
        remark: "",
      });
      setToolbarAction(null);
    } catch (error) {
      setAccessoryError(
        error instanceof Error
          ? error.message
          : "Failed to create accessory items",
      );
    }
  };

  const updateAccessoryItem = async (payload: ItemSubmitPayload) => {
    const activeItem = activeAction?.item;

    if (!activeItem) {
      return;
    }

    try {
      const response = await fetch(
        `${API_BASE_URL}/api/item-details/${encodeURIComponent(activeItem.id)}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders,
          },
          body: JSON.stringify({
            status: payload.status,
            remark: payload.remark,
          }),
        },
      );
      const data = await response.json();

      if (!response.ok || !data.ok) {
        throw new Error(data.message ?? "Failed to update accessory details");
      }

      savedEdits.current.set(activeItem.id, { status: payload.status as AccessoryStatus, remark: payload.remark.trim() });
      setAccessoryItems((items) => items.map((item) => item.id === activeItem.id
        ? { ...item, status: payload.status as AccessoryStatus, remark: payload.remark.trim() }
        : item));
      setActiveAction(null);
    } catch (error) {
      setAccessoryError(
        error instanceof Error
          ? error.message
          : "Failed to update accessory details",
      );
    }
  };

  const deleteAccessoryItem = async (): Promise<{ ok: boolean; message?: string }> => {
    const activeItem = activeAction?.item;
    if (!activeItem) return { ok: false, message: "No item is selected." };

    try {
      const response = await fetch(
        `${API_BASE_URL}/api/item-details/${encodeURIComponent(activeItem.id)}`,
        { method: "DELETE", headers: authHeaders },
      );
      const data = await response.json();
      if (!response.ok || !data.ok) {
        return { ok: false, message: data.message ?? "Failed to delete item." };
      }

      await Promise.all([loadAccessoryDetails(), loadItemFilterOptions()]);
      setActiveAction(null);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : "Failed to delete item.",
      };
    }
  };

  const openAddItemModal = () => {
    const defaultDepartment = "" as Department;
    const defaultRoom =
      serverDepartmentRoomMap[defaultDepartment]?.[0] ??
      departmentRoomMapState[defaultDepartment]?.[0] ??
      "";

    setNewAccessory({
      ...emptyNewAccessoryForm,
      department: defaultDepartment,
      room: defaultRoom,
      registeredDate: formatDate(new Date()),
    });
    setAccessoryError("");
    setToolbarAction("add");
  };

  return {
    headerProps: {
      insertFileInputRef,
      canExport: listComplete && filteredAccessories.length > 0,
      onInsertClick: () => insertFileInputRef.current?.click(),
      onInsertFile: handleInsertFile,
      onExport: exportVisibleAccessories,
      onAddItem: openAddItemModal,
    },
    accessoryError,
    filterBarProps: {
      hasActiveFilters,
      resetFilters,
      selectedCategory,
      selectedItemName,
      selectedDepartment,
      selectedRoom,
      categories,
      itemNames,
      departmentOptions,
      rooms,
      selectCategory,
      setSelectedItemName,
      onDepartmentChange: selectFilterDepartment,
      selectRoom,
      searchType,
      searchQuery,
      selectedAcademicYear,
      selectedDate,
      dateInput,
      calendarViewDate,
      academicYears,
      monthNames,
      onSearchTypeChange: selectSearchType,
      onSearchQueryChange: setSearchQuery,
      onAcademicYearChange: setSelectedAcademicYear,
      onDateChange: setSelectedDate,
      onDateInputChange: setDateInput,
      onCalendarViewDateChange: setCalendarViewDate,
      formatDate,
      isNoneFilter,
      noneFilterValue: NONE_FILTER,
      onTransferClick: () => {
        if (!listComplete) {
          setAccessoryError("Please wait for the complete item list before starting a transfer.");
          return;
        }
        setToolbarAction("transfer");
      },
    },
    tableProps: {
      filteredAccessories: filteredAccessories.slice((page - 1) * 50, page * 50),
      page,
      totalPages: Math.max(1, Math.ceil(filteredAccessories.length / 50)),
      onPageChange: setPage,
      loading: listLoading,
      statusClasses,
      openActionId,
      setOpenActionId,
      setSelectedQrItem: openQrModal,
      openActionDialog,
    },
    addItemModalProps: {
      isOpen: toolbarAction === "add",
      onClose: () => setToolbarAction(null),
      newAccessory,
      categories,
      statuses: Object.keys(statusClasses) as AccessoryStatus[],
      departments: Object.keys(serverDepartmentRoomMap).filter(
        (department) => department.toLowerCase() === "store",
      ) as Department[],
      departmentRoomMap: Object.fromEntries(
        Object.entries(serverDepartmentRoomMap).filter(
          ([department]) => department.toLowerCase() === "store",
        ),
      ) as Record<Department, readonly string[]>,
      departmentIds: serverDepartmentIds,
      roomIds: serverRoomIds,
      onSubmit: addAccessoryItem,
    },
    insertModalProps: {
      isOpen: toolbarAction === "insert",
      insertedFileName,
      onClose: () => setToolbarAction(null),
    },
    exportModalProps: {
      isOpen: toolbarAction === "export",
      visibleAccessoriesCount: filteredAccessories.length,
      onClose: () => setToolbarAction(null),
    },
    actionMenuModalProps: {
      errorMessage: accessoryError,
      activeAction,
      categories,
      statuses: Object.keys(statusClasses) as AccessoryStatus[],
      departments: Object.keys(departmentRoomMapState) as Department[],
      departmentRoomMap: departmentRoomMapState,
      onClose: () => setActiveAction(null),
      onSubmitEdit: updateAccessoryItem,
      onConfirmDelete: deleteAccessoryItem,
    },
    transferModalProps: {
      isOpen: toolbarAction === "transfer",
      onClose: () => setToolbarAction(null),
      categories,
      departments: transferDepartments,
      departmentRoomMap: transferDepartmentRoomMap,
      items: accessoryItems,
      initialFromDepartment: departmentName ?? user?.department?.name as Department | undefined,
      lockFromDepartment: user?.role.code === "DEPARTMENT_HEAD",
      onTransfer: handleTransfer,
    },
    qrScanModalProps: {
      selectedQrItem,
      statusClasses,
      onClose: () => setSelectedQrItemState(null),
    },
  };
}
