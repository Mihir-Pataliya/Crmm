export const EMPTY_WORKSHEET_FILTERS = {
  employeeName: "",
  datePreset: "all",
  startDate: "",
  endDate: "",
  verifyStatus: "",
};

const toDateKey = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;

export const getWorksheetDateRange = (filters, todayKey) => {
  if (filters.datePreset === "custom") {
    return { start: filters.startDate, end: filters.endDate };
  }
  if (filters.datePreset === "all") {
    return { start: "", end: "" };
  }

  const [year, month, day] = todayKey.split("-").map(Number);
  const today = new Date(year, month - 1, day);
  const offsetKey = (offset) => {
    const date = new Date(today);
    date.setDate(date.getDate() + offset);
    return toDateKey(date);
  };

  if (filters.datePreset === "today") {
    return { start: todayKey, end: todayKey };
  }
  if (filters.datePreset === "yesterday") {
    const yesterday = offsetKey(-1);
    return { start: yesterday, end: yesterday };
  }
  if (filters.datePreset === "last7") {
    return { start: offsetKey(-6), end: todayKey };
  }
  if (filters.datePreset === "last30") {
    return { start: offsetKey(-29), end: todayKey };
  }
  if (filters.datePreset === "thisMonth") {
    const start = `${year}-${String(month).padStart(2, "0")}-01`;
    const end = `${year}-${String(month).padStart(2, "0")}-${String(
      new Date(year, month, 0).getDate()
    ).padStart(2, "0")}`;
    return { start, end };
  }
  return { start: "", end: "" };
};

export const filterWorksheetRecords = (
  works,
  { search = "", isAdmin, filters = EMPTY_WORKSHEET_FILTERS, todayKey }
) => {
  const query = search.trim().toLowerCase();
  const dateRange = getWorksheetDateRange(filters, todayKey);

  return works.filter((work) => {
    const employeeName = String(work.employeeName || "");
    const taskName = String(work.TaskName || "");
    const employeeMatches = employeeName.toLowerCase().includes(query);
    const taskMatches = taskName.toLowerCase().includes(query);
    const textMatches = isAdmin
      ? employeeMatches || taskMatches
      : taskMatches;
    const workDate = String(work.WorkDate || "");
    const dateMatches =
      (!dateRange.start || workDate >= dateRange.start) &&
      (!dateRange.end || workDate <= dateRange.end);
    const employeeFilterMatches =
      !isAdmin || !filters.employeeName || employeeName === filters.employeeName;
    const statusFilterMatches =
      !filters.verifyStatus ||
      (work.VerifyStatus || "Pending") === filters.verifyStatus;

    return textMatches && employeeFilterMatches && dateMatches && statusFilterMatches;
  });
};

export const countWorksThisMonth = (works, todayKey) => {
  const { start, end } = getWorksheetDateRange(
    { datePreset: "thisMonth" },
    todayKey
  );
  return works.filter((work) => {
    const workDate = String(work.WorkDate || "");
    return workDate >= start && workDate <= end;
  }).length;
};
