
import { useState, useEffect } from "react";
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
} from "lucide-react";

import { useAuth } from "../contexts/AuthContext";
import { useRole } from "../contexts/RoleContext";
import { toast } from "../lib/toast";
import { apiFetch } from "../lib/api";
import { getBackendUrl } from "../lib/backendUrl";

const API_URL = getBackendUrl();

// Get today's date in YYYY-MM-DD format
const getToday = () => {
  const today = new Date();

  return `${today.getFullYear()}-${String(
    today.getMonth() + 1
  ).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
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
  const [workDateFilter, setWorkDateFilter] = useState("");
  const [verifyingWorkId, setVerifyingWorkId] = useState(null);

  const [taskName, setTaskName] = useState("");
  const [workDate, setWorkDate] = useState(getToday());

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

  const filteredWorks = works.filter((work) => {
    const query = search.trim().toLowerCase();
    const employeeMatches = (work.employeeName || "").toLowerCase().includes(query);
    const taskMatches = (work.TaskName || "").toLowerCase().includes(query);
    const dateMatches =
      !workDateFilter || work.WorkDate === workDateFilter;
    const textMatches = isAdmin
      ? employeeMatches || taskMatches
      : taskMatches;

    return textMatches && dateMatches;
  });

  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-7">

      {/* PAGE HEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-7">

        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-900">
            Daily Work Worksheet
          </h1>

          <p className="text-sm text-slate-500 mt-2">
            {isAdmin
              ? "Review and verify submitted employee work."
              : "Manage and track your daily work activities."}
          </p>
        </div>

        {!isAdmin && (
          <button
            onClick={openModal}
            className="flex items-center justify-center gap-2 px-5 py-3 bg-orange-500 hover:bg-orange-600 text-white rounded-xl font-semibold shadow-md transition-all"
          >
            <Plus size={19} />
            Add Work
          </button>
        )}

      </div>

      {/* SUMMARY CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-7">

        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">
                Total Work Entries
              </p>

              <h2 className="text-3xl font-bold text-slate-900 mt-2">
                {works.length}
              </h2>
            </div>

            <div className="w-12 h-12 bg-orange-50 text-orange-500 rounded-xl flex items-center justify-center">
              <ClipboardList size={24} />
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">
                Pending Verification
              </p>

              <h2 className="text-3xl font-bold text-yellow-600 mt-2">
                {works.filter(
                  (work) => work.VerifyStatus === "Pending"
                ).length}
              </h2>
            </div>

            <div className="w-12 h-12 bg-yellow-50 text-yellow-600 rounded-xl flex items-center justify-center">
              <Clock size={24} />
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">
                Verified Work
              </p>

              <h2 className="text-3xl font-bold text-green-600 mt-2">
                {works.filter(
                  (work) => work.VerifyStatus === "Verified"
                ).length}
              </h2>
            </div>

            <div className="w-12 h-12 bg-green-50 text-green-600 rounded-xl flex items-center justify-center">
              <CheckCircle2 size={24} />
            </div>
          </div>
        </div>

      </div>

      {/* WORK TABLE */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">

        <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">

          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Daily Work Records
            </h2>

            <p className="text-xs text-slate-500 mt-1">
              {isAdmin
                ? "View and manage all employee submissions."
                : "View your submitted work."}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
            <div className="relative w-full sm:w-72">
              <Search
                size={17}
                className="absolute left-3 top-3 text-slate-400"
              />

              <input
                type="text"
                placeholder={isAdmin ? "Search employee or task..." : "Search tasks..."}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:border-orange-400"
              />
            </div>

            {isAdmin && (
              <input
                type="date"
                aria-label="Filter by work date"
                value={workDateFilter}
                onChange={(e) => setWorkDateFilter(e.target.value)}
                className="w-full sm:w-auto px-3 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:border-orange-400"
              />
            )}
          </div>

        </div>

        <div className="overflow-x-auto">

          <table className="w-full text-sm text-left">

            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="px-5 py-4 font-semibold">Employee Name</th>
                <th className="px-5 py-4 font-semibold">Task Name</th>
                <th className="px-5 py-4 font-semibold">Work Date</th>
                <th className="px-5 py-4 font-semibold">Verify Date</th>
                <th className="px-5 py-4 font-semibold">Verify Status</th>
                <th className="px-5 py-4 font-semibold">Work Status</th>
                {isAdmin && <th className="px-5 py-4 font-semibold">Actions</th>}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">

              {fetching ? (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="text-center py-14 text-slate-500">
                    Loading daily work records...
                  </td>
                </tr>
              ) : filteredWorks.length === 0 ? (

                <tr>
                  <td
                    colSpan={isAdmin ? 7 : 6}
                    className="text-center py-14 text-slate-400"
                  >
                    <ClipboardList
                      size={35}
                      className="mx-auto mb-3 text-slate-300"
                    />

                    <p className="font-medium">
                      No work records found.
                    </p>

                    <p className="text-xs mt-1">
                      {isAdmin
                        ? "No employee records match these filters."
                        : "Add your first daily work entry."}
                    </p>
                  </td>
                </tr>

              ) : (

                filteredWorks.map((work) => (

                  <tr
                    key={work.id}
                    className="hover:bg-slate-50 transition-colors"
                  >

                    <td className="px-5 py-4 font-semibold text-slate-800">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-full bg-orange-50 text-orange-600 flex items-center justify-center">
                          <User size={15} />
                        </div>

                        {work.employeeName || "Unknown employee"}
                      </div>
                    </td>

                    <td className="px-5 py-4 text-slate-700">
                      <div className="flex items-center gap-2">
                        <FileText size={15} className="text-slate-400" />
                        {work.TaskName}
                      </div>
                    </td>

                    <td className="px-5 py-4 text-slate-600">
                      {work.WorkDate}
                    </td>

                    <td className="px-5 py-4 text-slate-600">
                      {work.VerifyDate
                        ? new Date(
                            work.VerifyDate.seconds
                              ? work.VerifyDate.seconds * 1000
                              : work.VerifyDate
                          ).toLocaleDateString()
                        : "-"}
                    </td>

                    <td className="px-5 py-4">
                      <span className={`px-3 py-1 rounded-full text-xs font-semibold ${
                        work.VerifyStatus === "Verified"
                          ? "bg-green-50 text-green-700"
                          : work.VerifyStatus === "Rejected"
                            ? "bg-red-50 text-red-700"
                            : "bg-yellow-50 text-yellow-700"
                      }`}>
                        {work.VerifyStatus || "Pending"}
                      </span>
                    </td>

                    <td className="px-5 py-4">
                      <span className="px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700">
                        {work.Status || "Pending"}
                      </span>
                    </td>

                    {isAdmin && (
                      <td className="px-5 py-4">
                        {work.VerifyStatus === "Pending" ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleVerifyWork(work, "Verified")}
                              disabled={verifyingWorkId === work.id}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-green-50 text-green-700 hover:bg-green-100 disabled:opacity-50 font-semibold text-xs"
                            >
                              <CheckCircle2 size={14} />
                              Verify
                            </button>
                            <button
                              type="button"
                              onClick={() => handleVerifyWork(work, "Rejected")}
                              disabled={verifyingWorkId === work.id}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-50 font-semibold text-xs"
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

      </div>

      {/* ADD WORK MODAL */}
      {showModal && !isAdmin && (

        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !loading && setShowModal(false)}
        >

          <div
            className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >

            {/* MODAL HEADER */}
            <div className="flex items-center justify-between p-6 border-b border-slate-100">

              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  Add Daily Work
                </h2>

                <p className="text-sm text-slate-500 mt-1">
                  Enter your daily work details.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setShowModal(false)}
                disabled={loading}
                className="p-2 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X size={20} />
              </button>

            </div>

            {/* MODAL FORM */}
            <form
              onSubmit={handleAddWork}
              className="p-6 space-y-5"
            >

              {/* EMPLOYEE NAME */}
              <div>

                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Employee Name
                </label>

                <div className="relative">

                  <User
                    size={18}
                    className="absolute left-3 top-3.5 text-slate-400"
                  />

                  <input
                    type="text"
                    value={user?.displayName || user?.email || ""}
                    readOnly
                    placeholder="Employee name"
                    className="w-full pl-10 pr-4 py-3 border border-slate-200 bg-slate-50 rounded-xl outline-none text-slate-600"
                    required
                  />

                </div>

              </div>

              {/* TASK NAME */}
              <div>

                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Task Title
                </label>

                <div className="relative">

                  <FileText
                    size={18}
                    className="absolute left-3 top-3.5 text-slate-400"
                  />

                  <input
                    type="text"
                    value={taskName}
                    onChange={(e) => setTaskName(e.target.value)}
                    placeholder="Enter your completed work..."
                    className="w-full pl-10 pr-4 py-3 border border-slate-200 rounded-xl outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                    required
                  />

                </div>

              </div>

              {/* WORK DATE */}
              <div>

                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Work Date
                </label>

                <div className="relative">

                  <CalendarDays
                    size={18}
                    className="absolute left-3 top-3.5 text-slate-400"
                  />

                  <input
                    type="date"
                    value={workDate}
                    max={getToday()}
                    onChange={(e) => setWorkDate(e.target.value)}
                    className="w-full pl-10 pr-4 py-3 border border-slate-200 rounded-xl outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                    required
                  />

                </div>

                <p className="text-xs text-slate-400 mt-2">
                  Today's date is selected automatically.
                </p>

              </div>

              {/* BUTTONS */}
              <div className="flex justify-end gap-3 pt-3 border-t border-slate-100">

                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  disabled={loading}
                  className="px-5 py-3 rounded-xl border border-slate-200 text-slate-600 font-semibold hover:bg-slate-50"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={loading}
                  className="px-6 py-3 rounded-xl bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-semibold flex items-center gap-2"
                >
                  {loading ? "Saving..." : (
                    <>
                      <Plus size={17} />
                      Save Work
                    </>
                  )}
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
