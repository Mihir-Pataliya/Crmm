
import { useState, useEffect, useRef } from "react";
import {
  Plus,
  ClipboardList,
  X,
  CalendarDays,
  User,
  FileText,
  Clock,
  CheckCircle2,
  Search,
  XCircle,
  AlignLeft,
  Briefcase,
  Loader2,
  Filter,
  ChevronDown,
} from "lucide-react";

import { useAuth } from "../contexts/AuthContext";
import { useRole } from "../contexts/RoleContext";
import { toast } from "../lib/toast";
import { apiFetch } from "../lib/api";
import { getBackendUrl } from "../lib/backendUrl";
import {
  countWorksThisMonth,
  EMPTY_WORKSHEET_FILTERS,
  filterWorksheetRecords,
} from "../lib/worksheetFilters";

const API_URL = getBackendUrl();
const WORK_STATUS_OPTIONS = ["Not Started", "In Progress", "Completed"];

// Get today's date in YYYY-MM-DD format
const getToday = () => {
  const today = new Date();

  return `${today.getFullYear()}-${String(
    today.getMonth() + 1
  ).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
};

const formatDate = (value) => {
  if (!value) return "-";

  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day).toLocaleDateString();
  }

  const timestamp =
    typeof value === "object"
      ? value.seconds ?? value._seconds
      : null;
  const date = new Date(timestamp != null ? timestamp * 1000 : value);

  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleDateString();
};

function WorkSheet() {
  const { user } = useAuth();
  const { isAdmin } = useRole();

  // Get a fresh Firebase ID token for authenticated backend requests.
  const getFirebaseAuthHeaders = async () => {
    if (!user) {
      throw new Error("Please login first.");
    }

    const firebaseToken = await user.getIdToken();
    return {
      Authorization: `Bearer ${firebaseToken}`,
    };
  };

  const [works, setWorks] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [search, setSearch] = useState("");
  const [calendarDate, setCalendarDate] = useState(getToday());
  const [filters, setFilters] = useState(EMPTY_WORKSHEET_FILTERS);
  const [draftFilters, setDraftFilters] = useState(EMPTY_WORKSHEET_FILTERS);
  const [showFilterPanel, setShowFilterPanel] = useState(false);
  const [employeeDropdownOpen, setEmployeeDropdownOpen] = useState(false);
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [verifyingWorkId, setVerifyingWorkId] = useState(null);
  const [updatingWorkStatusId, setUpdatingWorkStatusId] = useState(null);
  const statusUpdateInFlight = useRef(false);

  const [taskName, setTaskName] = useState("");
  const [workDescription, setWorkDescription] = useState("");
  const [workDate, setWorkDate] = useState(getToday());

  useEffect(() => {
    let timeoutId;
    const scheduleNextDay = () => {
      const now = new Date();
      const nextDay = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1
      );
      timeoutId = setTimeout(() => {
        setCalendarDate(getToday());
        scheduleNextDay();
      }, nextDay.getTime() - now.getTime() + 50);
    };

    scheduleNextDay();
    return () => clearTimeout(timeoutId);
  }, []);

  useEffect(() => {
    if (!user) {
      setWorks([]);
    }
  }, [user]);

  // The backend scopes employee reads by UID and authorizes the admin endpoint.
  const fetchWorks = async () => {
    if (!user) {
      setWorks([]);
      return;
    }

    try {
      setFetching(true);

      const authHeaders = await getFirebaseAuthHeaders();

      const res = await apiFetch(
        `${API_URL}/api/twilio/worksheet/${isAdmin ? "all" : "my"}`,
        {
          method: "GET",
          headers: authHeaders,
        }
      );

      const data = await res.json();

      if (!res.ok || data.success === false) {
        throw new Error(data.error || data.message || "Unable to fetch daily work records.");
      }

      // Supports common API response shapes: { works: [] } or { data: [] }
      const records = Array.isArray(data.works)
        ? data.works
        : Array.isArray(data.data)
          ? data.data
          : Array.isArray(data.records)
            ? data.records
            : [];

      records.sort((a, b) =>
        (b.WorkDate || "").localeCompare(a.WorkDate || "")
      );

      setWorks(records);
    } catch (error) {
      console.error("Fetch daily work error:", error);
      toast.error(error.message || "Unable to load daily work records.");
    } finally {
      setFetching(false);
    }
  };

  useEffect(() => {
    if (user) {
      fetchWorks();
    }
  }, [user, isAdmin]);

  // Open Add Work Modal
  const openModal = () => {
    setTaskName("");
    setWorkDescription("");
    setWorkDate(getToday());
    setShowModal(true);
  };

  // POST API: Save daily work
  const handleAddWork = async (e) => {
    e.preventDefault();

    if (!taskName.trim()) {
      toast.error("Task title is required.");
      return;
    }

    if (!workDescription.trim()) {
      toast.error("Work description is required.");
      return;
    }

    if (!workDate) {
      toast.error("Please select work date.");
      return;
    }

    if (!user) {
      toast.error("Please login first.");
      return;
    }

    setLoading(true);

    try {
      const authHeaders = await getFirebaseAuthHeaders();

      const res = await apiFetch(
        `${API_URL}/api/twilio/worksheet`,
        {
          method: "POST",
          headers: {
            ...authHeaders,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            TaskName: taskName.trim(),
            WorkDescription: workDescription.trim(),
            WorkDate: workDate,
          }),
        }
      );

      const data = await res.json();

      if (!res.ok || data.success === false) {
        throw new Error(data.error || data.message || "Failed to save daily work.");
      }

      toast.success("Daily work added successfully!");

      setTaskName("");
      setWorkDescription("");
      setWorkDate(getToday());
      setShowModal(false);

      // Refresh the table after successfully adding work
      await fetchWorks();
    } catch (error) {
      console.error("Error saving daily work:", error);
      toast.error(error.message || "Failed to save daily work.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyWork = async (work, VerifyStatus) => {
    if (!user) {
      toast.error("Please login first.");
      return;
    }

    setVerifyingWorkId(work.id);

    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await apiFetch(
        `${API_URL}/api/twilio/worksheet/${encodeURIComponent(work.id)}/verify`,
        {
          method: "PATCH",
          headers: {
            ...authHeaders,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ VerifyStatus }),
        }
      );
      const data = await res.json();

      if (!res.ok || data.success === false) {
        throw new Error(data.error || data.message || "Unable to update verification status.");
      }

      toast.success(`Work ${VerifyStatus.toLowerCase()} successfully.`);
      await fetchWorks();
    } catch (error) {
      console.error("Verify daily work error:", error);
      toast.error(error.message || "Unable to update verification status.");
    } finally {
      setVerifyingWorkId(null);
    }
  };

  const handleUpdateWorkStatus = async (work, Status) => {
    if (!user) {
      toast.error("Please login first.");
      return;
    }

    if (
      statusUpdateInFlight.current ||
      !WORK_STATUS_OPTIONS.includes(Status)
    ) {
      return;
    }

    statusUpdateInFlight.current = true;
    setUpdatingWorkStatusId(work.id);

    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await apiFetch(
        `${API_URL}/api/twilio/worksheet/${encodeURIComponent(work.id)}/status`,
        {
          method: "PATCH",
          headers: {
            ...authHeaders,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ Status }),
        }
      );
      const data = await res.json();

      if (!res.ok || data.success === false) {
        throw new Error(data.error || data.message || "Unable to update work status.");
      }

      toast.success("Work status updated successfully.");
      await fetchWorks();
    } catch (error) {
      console.error("Update daily work status error:", error);
      toast.error(error.message || "Unable to update work status.");
    } finally {
      statusUpdateInFlight.current = false;
      setUpdatingWorkStatusId(null);
    }
  };

  const filteredWorks = filterWorksheetRecords(works, {
    search,
    isAdmin,
    filters,
    todayKey: calendarDate,
  });
  const employeeNames = [...new Set(
    works
      .map((work) => work.employeeName)
      .filter((name) => typeof name === "string" && name.trim())
  )].sort((a, b) => a.localeCompare(b));
  const activeFilters = [
    ...(isAdmin && filters.employeeName
      ? [{ key: "employeeName", label: `Employee: ${filters.employeeName}` }]
      : []),
    ...(filters.datePreset !== "all"
      ? [{
          key: "date",
          label: `Date: ${
            filters.datePreset === "custom"
              ? `${filters.startDate} - ${filters.endDate}`
              : {
                  today: "Today",
                  yesterday: "Yesterday",
                  last7: "Last 7 Days",
                  last30: "Last 30 Days",
                  thisMonth: "This Month",
                }[filters.datePreset]
          }`,
        }]
      : []),
    ...(filters.verifyStatus
      ? [{ key: "verifyStatus", label: `Status: ${filters.verifyStatus}` }]
      : []),
  ];
  const thisMonthCount = countWorksThisMonth(works, calendarDate);

  const applyFilters = () => {
    if (
      draftFilters.datePreset === "custom" &&
      (!draftFilters.startDate || !draftFilters.endDate)
    ) {
      toast.error("Select both a start date and an end date.");
      return;
    }
    if (
      draftFilters.datePreset === "custom" &&
      draftFilters.startDate > draftFilters.endDate
    ) {
      toast.error("Start date must be on or before the end date.");
      return;
    }

    setFilters(draftFilters);
    setShowFilterPanel(false);
    setEmployeeDropdownOpen(false);
  };

  const resetFilters = () => {
    setFilters(EMPTY_WORKSHEET_FILTERS);
    setDraftFilters(EMPTY_WORKSHEET_FILTERS);
    setEmployeeSearch("");
    setEmployeeDropdownOpen(false);
  };

  const removeFilter = (key) => {
    const nextFilters = { ...filters };
    if (key === "date") {
      nextFilters.datePreset = "all";
      nextFilters.startDate = "";
      nextFilters.endDate = "";
    } else {
      nextFilters[key] = "";
    }
    setFilters(nextFilters);
    setDraftFilters(nextFilters);
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-50 p-4 md:p-7">
      <div className="mx-auto w-full max-w-[1440px]">
        <header className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
              Daily Work Worksheet
            </h1>
            <p className="mt-2 text-sm text-slate-500">
              {isAdmin
                ? "Review and verify submitted employee work."
                : "Manage and track your daily work activities."}
            </p>
          </div>
          {!isAdmin && (
            <button
              type="button"
              onClick={openModal}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
            >
              <Plus size={19} />
              Add Work
            </button>
          )}
        </header>

        <section aria-label="Worksheet summary" className="mb-7 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-slate-500">Total Work Entries</p>
                <p className="mt-2 text-3xl font-bold text-slate-900">{works.length}</p>
              </div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <ClipboardList size={23} />
              </div>
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-slate-500">Pending Verification</p>
                <p className="mt-2 text-3xl font-bold text-orange-600">
                  {works.filter((work) => work.VerifyStatus === "Pending").length}
                </p>
              </div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
                <Clock size={23} />
              </div>
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-slate-500">Verified Work</p>
                <p className="mt-2 text-3xl font-bold text-green-600">
                  {works.filter((work) => work.VerifyStatus === "Verified").length}
                </p>
              </div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-green-50 text-green-600">
                <CheckCircle2 size={23} />
              </div>
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-slate-500">This Month</p>
                <p className="mt-2 text-3xl font-bold text-purple-600">{thisMonthCount}</p>
              </div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-purple-50 text-purple-600">
                <CalendarDays size={23} />
              </div>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col justify-between gap-4 border-b border-slate-100 p-5 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Daily Work Records</h2>
              <p className="mt-1 text-xs text-slate-500">
                {isAdmin
                  ? "View and manage all employee submissions."
                  : "View your submitted work and verification status."}
              </p>
              <p className="mt-2 text-xs font-medium text-slate-500" aria-live="polite">
                Showing {filteredWorks.length} of {works.length} records
              </p>
            </div>
            <div className="relative flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-72">
                <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  placeholder={isAdmin ? "Search employee or task..." : "Search tasks..."}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label={isAdmin ? "Search employees or tasks" : "Search tasks"}
                  className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-10 text-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Clear search"
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded text-slate-400 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
              <div className="relative shrink-0">
                <button
                  type="button"
                  aria-expanded={showFilterPanel}
                  aria-controls="worksheet-filter-panel"
                  onClick={() => {
                    if (showFilterPanel) {
                      setShowFilterPanel(false);
                    } else {
                      setDraftFilters({ ...filters });
                      setShowFilterPanel(true);
                    }
                  }}
                  className={`inline-flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 sm:w-auto ${
                    activeFilters.length
                      ? "border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Filter size={16} />
                  Filter
                  {activeFilters.length > 0 && (
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-blue-600 px-1 text-[11px] font-bold text-white">
                      {activeFilters.length}
                    </span>
                  )}
                </button>
                {showFilterPanel && (
                  <div
                    id="worksheet-filter-panel"
                    className="absolute right-0 top-full z-30 mt-2 w-[min(90vw,24rem)] max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
                  >
                    <div className="mb-4 flex items-center justify-between">
                      <h3 className="font-semibold text-slate-900">Filter records</h3>
                      <button
                        type="button"
                        onClick={() => setShowFilterPanel(false)}
                        aria-label="Close filters"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <X size={17} />
                      </button>
                    </div>
                    <div className="space-y-4">
                      {isAdmin && (
                        <div>
                          <label className="mb-2 block text-xs font-semibold text-slate-600">
                            Employee Name
                          </label>
                          <div className="relative">
                            <button
                              type="button"
                              aria-expanded={employeeDropdownOpen}
                              onClick={() => setEmployeeDropdownOpen((open) => !open)}
                              className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left text-sm text-slate-700 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                            >
                              <span className={draftFilters.employeeName ? "text-slate-800" : "text-slate-400"}>
                                {draftFilters.employeeName || "All Employees"}
                              </span>
                              <ChevronDown size={16} className="text-slate-400" />
                            </button>
                            {employeeDropdownOpen && (
                              <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-60 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
                                <div className="border-b border-slate-100 p-2">
                                  <div className="relative">
                                    <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                                    <input
                                      type="search"
                                      value={employeeSearch}
                                      onChange={(e) => setEmployeeSearch(e.target.value)}
                                      placeholder="Search employees..."
                                      aria-label="Search employees"
                                      className="w-full rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-sm outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
                                    />
                                  </div>
                                </div>
                                <div className="max-h-44 overflow-y-auto p-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDraftFilters((current) => ({ ...current, employeeName: "" }));
                                      setEmployeeDropdownOpen(false);
                                      setEmployeeSearch("");
                                    }}
                                    className="w-full rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50"
                                  >
                                    All Employees
                                  </button>
                                  {employeeNames
                                    .filter((name) => name.toLowerCase().includes(employeeSearch.trim().toLowerCase()))
                                    .map((name) => (
                                      <button
                                        key={name}
                                        type="button"
                                        onClick={() => {
                                          setDraftFilters((current) => ({ ...current, employeeName: name }));
                                          setEmployeeDropdownOpen(false);
                                          setEmployeeSearch("");
                                        }}
                                        className={`w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-blue-50 ${
                                          draftFilters.employeeName === name
                                            ? "bg-blue-50 font-semibold text-blue-700"
                                            : "text-slate-700"
                                        }`}
                                      >
                                        {name}
                                      </button>
                                    ))}
                                  {employeeNames.filter((name) =>
                                    name.toLowerCase().includes(employeeSearch.trim().toLowerCase())
                                  ).length === 0 && (
                                    <p className="px-3 py-3 text-sm text-slate-400">No employees found.</p>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      <div>
                        <label htmlFor="worksheet-date-range" className="mb-2 block text-xs font-semibold text-slate-600">
                          Date Range
                        </label>
                        <select
                          id="worksheet-date-range"
                          value={draftFilters.datePreset}
                          onChange={(e) => setDraftFilters((current) => ({
                            ...current,
                            datePreset: e.target.value,
                          }))}
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                        >
                          <option value="all">All Dates</option>
                          <option value="today">Today</option>
                          <option value="yesterday">Yesterday</option>
                          <option value="last7">Last 7 Days</option>
                          <option value="last30">Last 30 Days</option>
                          <option value="thisMonth">This Month</option>
                          <option value="custom">Custom Date Range</option>
                        </select>
                        {draftFilters.datePreset === "custom" && (
                          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                              <label htmlFor="worksheet-filter-start" className="mb-1.5 block text-xs text-slate-500">
                                Start Date
                              </label>
                              <input
                                id="worksheet-filter-start"
                                type="date"
                                value={draftFilters.startDate}
                                onChange={(e) => setDraftFilters((current) => ({
                                  ...current,
                                  startDate: e.target.value,
                                }))}
                                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                              />
                            </div>
                            <div>
                              <label htmlFor="worksheet-filter-end" className="mb-1.5 block text-xs text-slate-500">
                                End Date
                              </label>
                              <input
                                id="worksheet-filter-end"
                                type="date"
                                value={draftFilters.endDate}
                                onChange={(e) => setDraftFilters((current) => ({
                                  ...current,
                                  endDate: e.target.value,
                                }))}
                                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      <div>
                        <label htmlFor="worksheet-verification-filter" className="mb-2 block text-xs font-semibold text-slate-600">
                          Verification Status
                        </label>
                        <select
                          id="worksheet-verification-filter"
                          value={draftFilters.verifyStatus}
                          onChange={(e) => setDraftFilters((current) => ({
                            ...current,
                            verifyStatus: e.target.value,
                          }))}
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                        >
                          <option value="">All Statuses</option>
                          <option value="Pending">Pending</option>
                          <option value="Verified">Verified</option>
                          <option value="Rejected">Rejected</option>
                        </select>
                      </div>
                    </div>
                    <div className="mt-5 flex gap-2 border-t border-slate-100 pt-4">
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-50"
                      >
                        Reset Filters
                      </button>
                      <button
                        type="button"
                        onClick={applyFilters}
                        className="flex-1 rounded-xl bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
                      >
                        Apply Filters
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
          {activeFilters.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3">
              {activeFilters.map((filter) => (
                <span
                  key={filter.key}
                  className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 py-1 pl-3 pr-1.5 text-xs font-medium text-blue-700"
                >
                  {filter.label}
                  <button
                    type="button"
                    aria-label={`Remove ${filter.label} filter`}
                    onClick={() => removeFilter(filter.key)}
                    className="rounded-full p-0.5 text-blue-500 transition-colors hover:bg-blue-100 hover:text-blue-800"
                  >
                    <X size={13} />
                  </button>
                </span>
              ))}
              <button
                type="button"
                onClick={resetFilters}
                className="px-2 py-1 text-xs font-semibold text-slate-500 underline-offset-2 hover:text-blue-700 hover:underline"
              >
                Clear All
              </button>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[850px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-5 py-4 font-semibold">Employee Name</th>
                  <th scope="col" className="px-5 py-4 font-semibold">Task Name</th>
                  <th scope="col" className="px-5 py-4 font-semibold">Work Date</th>
                  <th scope="col" className="px-5 py-4 font-semibold">Verify Date</th>
                  <th scope="col" className="px-5 py-4 font-semibold">Verify Status</th>
                  <th scope="col" className="px-5 py-4 font-semibold">Work Status</th>
                  {isAdmin && <th scope="col" className="px-5 py-4 font-semibold">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fetching ? (
                  <tr>
                    <td colSpan={isAdmin ? 7 : 6} className="py-14 text-center text-slate-500">
                      <Loader2 size={22} className="mx-auto mb-3 animate-spin text-blue-600" />
                      Loading daily work records...
                    </td>
                  </tr>
                ) : filteredWorks.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 7 : 6} className="py-14 text-center text-slate-500">
                      <ClipboardList size={36} className="mx-auto mb-3 text-slate-300" />
                      <p className="font-semibold text-slate-700">No work records found.</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {isAdmin
                          ? "No employee records match these filters."
                          : "Add your first daily work entry."}
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredWorks.map((work) => (
                    <tr key={work.id} className="transition-colors hover:bg-slate-50">
                      <td className="whitespace-nowrap px-5 py-4 font-semibold text-slate-800">
                        <div className="flex items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                            <User size={16} />
                          </span>
                          {work.employeeName || "Unknown employee"}
                        </div>
                      </td>
                      <td className="px-5 py-4 font-medium text-slate-700">
                        <div className="flex items-center gap-2">
                          <FileText size={16} className="shrink-0 text-blue-500" />
                          <span>{work.TaskName}</span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-5 py-4 text-slate-600">{formatDate(work.WorkDate)}</td>
                      <td className="whitespace-nowrap px-5 py-4 text-slate-600">{formatDate(work.VerifyDate)}</td>
                      <td className="whitespace-nowrap px-5 py-4">
                        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
                          work.VerifyStatus === "Verified"
                            ? "bg-green-50 text-green-700"
                            : work.VerifyStatus === "Rejected"
                              ? "bg-red-50 text-red-700"
                              : "bg-orange-50 text-orange-700"
                        }`}>
                          {work.VerifyStatus || "Pending"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-5 py-4">
                        {isAdmin ? (
                          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
                            work.Status === "Completed"
                              ? "bg-green-50 text-green-700"
                              : work.Status === "In Progress"
                                ? "bg-orange-50 text-orange-700"
                                : "bg-blue-50 text-blue-700"
                          }`}>
                            {WORK_STATUS_OPTIONS.includes(work.Status)
                              ? work.Status
                              : "Not Started"}
                          </span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <select
                              aria-label={`Update work status for ${work.TaskName || "work entry"}`}
                              value={WORK_STATUS_OPTIONS.includes(work.Status)
                                ? work.Status
                                : "Not Started"}
                              onChange={(e) => handleUpdateWorkStatus(work, e.target.value)}
                              disabled={updatingWorkStatusId !== null}
                              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {WORK_STATUS_OPTIONS.map((status) => (
                                <option key={status} value={status}>{status}</option>
                              ))}
                            </select>
                            {updatingWorkStatusId === work.id && (
                              <Loader2 size={15} className="animate-spin text-blue-600" aria-label="Saving work status" />
                            )}
                          </div>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="whitespace-nowrap px-5 py-4">
                          {work.VerifyStatus === "Pending" ? (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleVerifyWork(work, "Verified")}
                                disabled={verifyingWorkId === work.id}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-green-50 px-3 py-1.5 text-xs font-semibold text-green-700 transition-colors hover:bg-green-100 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {verifyingWorkId === work.id
                                  ? <Loader2 size={14} className="animate-spin" />
                                  : <CheckCircle2 size={14} />}
                                Verify
                              </button>
                              <button
                                type="button"
                                onClick={() => handleVerifyWork(work, "Rejected")}
                                disabled={verifyingWorkId === work.id}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <XCircle size={14} />
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">Reviewed</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {showModal && !isAdmin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/55 p-3 backdrop-blur-sm sm:p-6"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !loading) setShowModal(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-work-title"
            className="my-auto flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-slate-100 px-5 py-5 sm:px-7">
              <div className="flex items-center gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                  <Briefcase size={23} />
                </div>
                <div>
                  <h2 id="add-work-title" className="text-xl font-bold text-slate-900">Add Daily Work</h2>
                  <p className="mt-1 text-sm text-slate-500">Enter the details of your work activity.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !loading && setShowModal(false)}
                disabled={loading}
                aria-label="Close dialog"
                className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleAddWork} className="overflow-y-auto px-5 py-5 sm:px-7 sm:py-6">
              <div className="space-y-5">
                <div>
                  <label htmlFor="worksheet-employee" className="mb-2 block text-sm font-semibold text-slate-700">
                    Employee Name
                  </label>
                  <div className="relative">
                    <User size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="worksheet-employee"
                      type="text"
                      value={user?.displayName || user?.email || ""}
                      readOnly
                      placeholder="Employee name"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 py-3 pl-10 pr-4 text-sm text-slate-600 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <label htmlFor="worksheet-task" className="text-sm font-semibold text-slate-700">Task Title</label>
                    <span className="text-xs text-slate-400">{taskName.length}/100</span>
                  </div>
                  <div className="relative">
                    <FileText size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="worksheet-task"
                      type="text"
                      value={taskName}
                      onChange={(e) => setTaskName(e.target.value)}
                      placeholder="Enter task title..."
                      maxLength={100}
                      required
                      className="w-full rounded-xl border border-slate-200 py-3 pl-10 pr-4 text-sm outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                    />
                  </div>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <label htmlFor="worksheet-description" className="text-sm font-semibold text-slate-700">Work Description</label>
                    <span className="text-xs text-slate-400">{workDescription.length}/500</span>
                  </div>
                  <div className="relative">
                    <AlignLeft size={17} className="absolute left-3 top-3.5 text-slate-400" />
                    <textarea
                      id="worksheet-description"
                      value={workDescription}
                      onChange={(e) => setWorkDescription(e.target.value)}
                      placeholder="Describe your work in detail..."
                      maxLength={500}
                      required
                      rows={4}
                      className="w-full resize-y rounded-xl border border-slate-200 py-3 pl-10 pr-4 text-sm outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="worksheet-date" className="mb-2 block text-sm font-semibold text-slate-700">
                    Work Date
                  </label>
                  <div className="relative">
                    <CalendarDays size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="worksheet-date"
                      type="date"
                      value={workDate}
                      max={getToday()}
                      onChange={(e) => setWorkDate(e.target.value)}
                      required
                      className="w-full rounded-xl border border-slate-200 py-3 pl-10 pr-4 text-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                    />
                  </div>
                  <p className="mt-2 text-xs text-slate-400">Today's date is selected automatically.</p>
                </div>
              </div>

              <div className="mt-6 flex flex-col-reverse gap-3 border-t border-slate-100 pt-5 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => !loading && setShowModal(false)}
                  disabled={loading}
                  className="rounded-xl border border-slate-300 bg-white px-5 py-3 font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3 font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loading
                    ? <><Loader2 size={17} className="animate-spin" /> Saving...</>
                    : <><Plus size={17} /> Add Work</>}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default WorkSheet;
