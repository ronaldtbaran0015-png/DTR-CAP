import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Database,
  Download,
  History,
  KeyRound,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  ScanFace,
  ShieldCheck,
  Trash2,
  UserCog,
  Users,
} from 'lucide-react';
import { apiFetch, getMemorySessionToken } from '../lib/api.ts';
import { BranchGeofenceMap } from './BranchGeofenceMap.tsx';
import { FaceEnrollmentModal } from './FaceEnrollmentModal.tsx';
import type {
  AuditLog,
  AuthUser,
  BackupRecord,
  Branch,
  Department,
  Holiday,
  Kiosk,
  PayrollPolicy,
  UserAccount,
  UserRole,
  WorkSchedule,
} from '../types/dtr.ts';

interface HrOrgAndSystemPanelProps {
  section: 'users' | 'org' | 'policies' | 'audit' | 'backups';
  currentUser: AuthUser;
  branches: Branch[];
  departments: Department[];
  schedules: WorkSchedule[];
  kiosks: Kiosk[];
  holidays: Holiday[];
  policy: PayrollPolicy | null;
  onRefreshOrg: () => void;
  initialOrgTab?: 'employees' | 'branches' | 'departments' | 'schedules' | 'holidays';
  initialOrgTabKey?: number;
}

const ROLE_DISPLAY: Record<UserRole, string> = {
  super_admin: 'System Admin',
  hr_admin: 'HR',
  manager: 'Manager',
  employee: 'Employee',
};

const WEEK_DAYS = [
  { id: 1, short: 'Mon' },
  { id: 2, short: 'Tue' },
  { id: 3, short: 'Wed' },
  { id: 4, short: 'Thu' },
  { id: 5, short: 'Fri' },
  { id: 6, short: 'Sat' },
  { id: 0, short: 'Sun' },
];

function parseScheduleWorkingDays(raw: unknown, fallback = [1, 2, 3, 4, 5]): number[] {
  if (Array.isArray(raw)) {
    const nums = raw.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
    return nums.length > 0 ? nums : fallback;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const nums = parsed.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
        return nums.length > 0 ? nums : fallback;
      }
    } catch {
      // ignore
    }
  }
  return fallback;
}

function format12Hour(hhmm?: string | null): string {
  if (!hhmm || !hhmm.includes(':')) return '—';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function hhmmToMins(hhmm?: string | null): number {
  if (!hhmm || !hhmm.includes(':')) return 0;
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function computeScheduleHoursLabel(amIn?: string | null, amOut?: string | null, pmIn?: string | null, pmOut?: string | null): string {
  if (!amIn || !pmOut) return '—';
  const s = hhmmToMins(amIn);
  const e = hhmmToMins(pmOut);
  if (amOut && pmIn) {
    const aEnd = hhmmToMins(amOut);
    const pStart = hhmmToMins(pmIn);
    if (aEnd > s && e > pStart) {
      return `${(((aEnd - s) + (e - pStart)) / 60).toFixed(1)} hrs/day`;
    }
  }
  const diff = e > s ? e - s : 1440 - s + e;
  return `${(diff / 60).toFixed(1)} hrs/day`;
}

export const HrOrgAndSystemPanel: React.FC<HrOrgAndSystemPanelProps> = ({
  section,
  currentUser,
  branches,
  departments,
  schedules,
  kiosks,
  holidays,
  policy,
  onRefreshOrg,
  initialOrgTab,
  initialOrgTabKey,
}) => {
  const isSuperAdmin = currentUser.role === 'super_admin';
  const [orgTab, setOrgTab] = useState<'employees' | 'branches' | 'departments' | 'schedules' | 'holidays'>(
    initialOrgTab || 'employees'
  );

  useEffect(() => {
    if (section === 'org' && initialOrgTab) {
      setOrgTab(initialOrgTab);
    }
  }, [section, initialOrgTab, initialOrgTabKey]);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [storageStatus, setStorageStatus] = useState<{
    storageMode: 'hybrid' | 'local' | 'cloud';
    localActive: boolean;
    configured: boolean;
    tableReady: boolean;
    remoteRows: number;
    companiesInCloud: number;
    companiesInLocal: number;
    message: string;
  } | null>(null);
  const [syncingStorage, setSyncingStorage] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // User Provisioning Form
  const [showUserForm, setShowUserForm] = useState(false);
  const [uFullName, setUFullName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uRole, setURole] = useState<UserRole>('employee');
  const [uBranch, setUBranch] = useState(branches[0]?.id || '');
  const [uLinkEmployee, setULinkEmployee] = useState(true);
  const [uEmpNum, setUEmpNum] = useState('');
  const [uPos, setUPos] = useState('');
  const [uDept, setUDept] = useState(departments[0]?.id || '');
  const [uSched, setUSched] = useState(schedules[0]?.id || '');
  const [uPin, setUPin] = useState('1234');
  const [uFieldEx, setUFieldEx] = useState(false);

  // Edit User Modal / Inline Panel
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('employee');
  const [editBranch, setEditBranch] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [editNewPassword, setEditNewPassword] = useState('');
  const [editLinkEmp, setEditLinkEmp] = useState(false);
  const [editEmpNum, setEditEmpNum] = useState('');
  const [editDept, setEditDept] = useState('');
  const [editSched, setEditSched] = useState('');
  const [editPos, setEditPos] = useState('');
  const [editEmpStatus, setEditEmpStatus] = useState('active');
  const [editPin, setEditPin] = useState('');
  const [editFieldEx, setEditFieldEx] = useState(false);

  // Quick Employee Form (Org -> Employees tab)
  const [showEmpForm, setShowEmpForm] = useState(false);
  const [empNum, setEmpNum] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [empEmail, setEmpEmail] = useState('');
  const [empPassword, setEmpPassword] = useState('');
  const [empPos, setEmpPos] = useState('');
  const [empRole, setEmpRole] = useState<UserRole>('employee');
  const [empDept, setEmpDept] = useState(departments[0]?.id || '');
  const [empBranch, setEmpBranch] = useState(branches[0]?.id || '');
  const [empSched, setEmpSched] = useState(schedules[0]?.id || '');
  const [empPin, setEmpPin] = useState('1234');
  const [empFieldEx, setEmpFieldEx] = useState(false);

  // Edit Employee Form (Org -> Employees tab)
  const [editingEmp, setEditingEmp] = useState<any | null>(null);
  const [eEmpNum, setEEmpNum] = useState('');
  const [eFirstName, setEFirstName] = useState('');
  const [eLastName, setELastName] = useState('');
  const [eEmpEmail, setEEmpEmail] = useState('');
  const [eEmpPos, setEEmpPos] = useState('');
  const [eEmpRole, setEEmpRole] = useState<UserRole>('employee');
  const [eEmpBranch, setEEmpBranch] = useState('');
  const [eEmpDept, setEEmpDept] = useState('');
  const [eEmpSched, setEEmpSched] = useState('');
  const [eEmpStatus, setEEmpStatus] = useState('active');
  const [eEmpPin, setEEmpPin] = useState('');
  const [eEmpPassword, setEEmpPassword] = useState('');
  const [eEmpFieldEx, setEEmpFieldEx] = useState(false);

  // Branch Form
  const [brCode, setBrCode] = useState('');
  const [brName, setBrName] = useState('');
  const [brAddr, setBrAddr] = useState('');
  const [brLat, setBrLat] = useState<string>('14.5873');
  const [brLng, setBrLng] = useState<string>('121.0615');
  const [brRad, setBrRad] = useState<number>(180);
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [editBrCode, setEditBrCode] = useState('');
  const [editBrName, setEditBrName] = useState('');
  const [editBrAddr, setEditBrAddr] = useState('');
  const [editBrLat, setEditBrLat] = useState<string>('');
  const [editBrLng, setEditBrLng] = useState<string>('');
  const [editBrRad, setEditBrRad] = useState<number>(180);
  const [detectingBranchGps, setDetectingBranchGps] = useState<'add' | 'edit' | null>(null);
  const [addMapPickActive, setAddMapPickActive] = useState(false);

  // Kiosk Form
  const [kCode, setKCode] = useState('');
  const [kName, setKName] = useState('');
  const [kBranch, setKBranch] = useState(branches[0]?.id || '');
  const [kLoc, setKLoc] = useState('');

  // Department Form
  const [dCode, setDCode] = useState('');
  const [dName, setDName] = useState('');
  const [dBranch, setDBranch] = useState(branches[0]?.id || '');

  // Schedule Create Form
  const [sName, setSName] = useState('');
  const [sType, setSType] = useState<'fixed' | 'flexi' | 'split' | 'night'>('fixed');
  const [sAmIn, setSAmIn] = useState('08:00');
  const [sAmOut, setSAmOut] = useState('12:00');
  const [sPmIn, setSPmIn] = useState('13:00');
  const [sPmOut, setSPmOut] = useState('17:00');
  const [sWorkDays, setSWorkDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [sGrace, setSGrace] = useState<number>(15);
  const [sRounding, setSRounding] = useState<number>(0);
  const [sCompressed, setSCompressed] = useState<boolean>(false);
  const [sFridayNormal, setSFridayNormal] = useState<boolean>(false);
  const [sFridaySchedId, setSFridaySchedId] = useState<string>('');

  // Schedule Edit Form
  const [editingSchedId, setEditingSchedId] = useState<string | null>(null);
  const [eSchedName, setESchedName] = useState('');
  const [eSchedType, setESchedType] = useState<'fixed' | 'flexi' | 'split' | 'night'>('fixed');
  const [eSchedAmIn, setESchedAmIn] = useState('08:00');
  const [eSchedAmOut, setESchedAmOut] = useState('12:00');
  const [eSchedPmIn, setESchedPmIn] = useState('13:00');
  const [eSchedPmOut, setESchedPmOut] = useState('17:00');
  const [eSchedWorkDays, setESchedWorkDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [eSchedGrace, setESchedGrace] = useState<number>(15);
  const [eSchedRounding, setESchedRounding] = useState<number>(0);
  const [eSchedCompressed, setESchedCompressed] = useState<boolean>(false);
  const [eSchedFridayNormal, setESchedFridayNormal] = useState<boolean>(false);
  const [eSchedFridaySchedId, setESchedFridaySchedId] = useState<string>('');

  // Holiday Form
  const [hDate, setHDate] = useState('');
  const [hName, setHName] = useState('');
  const [hType, setHType] = useState<'regular' | 'special_non_working'>('regular');

  // Policy Form
  const [polState, setPolState] = useState<any>(null);
  const [faceTargetEmp, setFaceTargetEmp] = useState<any | null>(null);
  const [uFaceData, setUFaceData] = useState<{ descriptor: number[]; photoUrl: string } | null>(null);
  const [empFaceData, setEmpFaceData] = useState<{ descriptor: number[]; photoUrl: string } | null>(null);
  const [localFaceModalFor, setLocalFaceModalFor] = useState<'user' | 'emp' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    type: 'user' | 'employee';
    id: string;
    name: string;
    subtitle: string;
    hasEmployee?: boolean;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (policy) setPolState(policy);
  }, [policy]);

  useEffect(() => {
    if (branches.length > 0 && !uBranch) setUBranch(branches[0].id);
    if (departments.length > 0 && !uDept) setUDept(departments[0].id);
    if (schedules.length > 0 && !uSched) setUSched(schedules[0].id);
    if (branches.length > 0 && !empBranch) setEmpBranch(branches[0].id);
    if (departments.length > 0 && !empDept) setEmpDept(departments[0].id);
    if (schedules.length > 0 && !empSched) setEmpSched(schedules[0].id);
    if (branches.length > 0 && !kBranch) setKBranch(branches[0].id);
    if (branches.length > 0 && !dBranch) setDBranch(branches[0].id);
  }, [branches, departments, schedules, uBranch, uDept, uSched, empBranch, empDept, empSched, kBranch, dBranch]);

  const loadUsers = useCallback(async () => {
    const res = await apiFetch('/api/users');
    setUsers(res.users || []);
  }, []);

  const loadEmployees = useCallback(async () => {
    const res = await apiFetch('/api/employees');
    setEmployees(res.employees || []);
  }, []);

  const loadAudit = useCallback(async () => {
    const res = await apiFetch('/api/audit-logs');
    setAuditLogs(res.logs || []);
  }, []);

  const loadBackups = useCallback(async () => {
    const res = await apiFetch('/api/backups');
    setBackups(res.backups || []);
  }, []);

  const loadStorageStatus = useCallback(async () => {
    try {
      const res = await apiFetch('/api/system/storage-check');
      setStorageStatus(res);
    } catch {
      // ignore non-critical status fetch error
    }
  }, []);

  useEffect(() => {
    setErrorMsg(null);
    if (section === 'users') loadUsers();
    if (section === 'org') loadEmployees();
    if (section === 'audit') loadAudit();
    if (section === 'backups') {
      loadBackups();
      loadStorageStatus();
    }
  }, [section, schedules, loadUsers, loadEmployees, loadAudit, loadBackups, loadStorageStatus]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    const shouldLinkEmp = uRole === 'employee' || uLinkEmployee;
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          fullName: uFullName,
          email: uEmail,
          password: uPassword,
          role: uRole,
          branchId: uBranch || branches[0]?.id || null,
          createEmployeeProfile: shouldLinkEmp,
          employeeNumber: uEmpNum,
          positionTitle: uPos,
          departmentId: uDept || departments[0]?.id,
          scheduleId: uSched || schedules[0]?.id,
          pin: uPin,
          allowFieldException: uFieldEx,
          faceDescriptor: shouldLinkEmp && uFaceData ? uFaceData.descriptor : undefined,
          facePhotoUrl: shouldLinkEmp && uFaceData ? uFaceData.photoUrl : undefined,
        }),
      });
      setShowUserForm(false);
      setUFullName('');
      setUEmail('');
      setUPassword('');
      setUEmpNum('');
      setUPos('');
      setUFaceData(null);
      setStatusMsg(
        `User account created with ${ROLE_DISPLAY[uRole]} access${shouldLinkEmp && uFaceData ? ' and Face ID enrolled' : ''}.`
      );
      loadUsers();
      if (shouldLinkEmp) loadEmployees();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to create user');
    }
  };

  const openEditUser = (u: UserAccount) => {
    setEditingUser(u);
    setEditFullName(u.full_name || '');
    setEditEmail(u.email || '');
    setEditRole(u.role);
    setEditBranch(u.branch_id || branches[0]?.id || '');
    setEditActive(Boolean(u.is_active));
    setEditNewPassword('');
    setEditLinkEmp(Boolean(u.employee_id) || u.role === 'employee');
    setEditEmpNum(u.employee_number || '');
    setEditDept(u.department_id || departments[0]?.id || '');
    setEditSched(u.schedule_id || schedules[0]?.id || '');
    setEditPos(u.position_title || '');
    setEditEmpStatus(u.employment_status || 'active');
    setEditPin('');
    setEditFieldEx(Boolean(u.allow_field_exception));
    setErrorMsg(null);
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setErrorMsg(null);
    setStatusMsg(null);
    const shouldHaveEmp = Boolean(editingUser.employee_id) || editRole === 'employee' || editLinkEmp;
    const cleanEmpNum = editEmpNum.trim();
    if (shouldHaveEmp && cleanEmpNum && !/^\d+$/.test(cleanEmpNum)) {
      setErrorMsg('Employee ID / number must contain digits only (e.g. 0001).');
      return;
    }
    if (editPin.trim() && !/^\d{4,6}$/.test(editPin.trim())) {
      setErrorMsg('Kiosk PIN must be 4 to 6 digits only.');
      return;
    }
    try {
      await apiFetch(`/api/users/${editingUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: editFullName.trim(),
          email: editEmail.trim(),
          role: editRole,
          branchId: editBranch || null,
          isActive: editActive,
          newPassword: editNewPassword || undefined,
          createEmployeeProfile: shouldHaveEmp,
          employeeNumber: shouldHaveEmp && cleanEmpNum ? cleanEmpNum : undefined,
          departmentId: shouldHaveEmp ? editDept || departments[0]?.id : undefined,
          scheduleId: shouldHaveEmp ? editSched || schedules[0]?.id : undefined,
          positionTitle: shouldHaveEmp ? editPos.trim() : undefined,
          employmentStatus: shouldHaveEmp ? editEmpStatus : undefined,
          pin: shouldHaveEmp && editPin.trim() ? editPin.trim() : undefined,
          allowFieldException: shouldHaveEmp ? editFieldEx : undefined,
        }),
      });
      setEditingUser(null);
      setEditNewPassword('');
      setEditPin('');
      setStatusMsg('User and employee details updated.');
      loadUsers();
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update user');
    }
  };

  const openEditEmployee = (emp: any) => {
    setEditingEmp(emp);
    setEEmpNum(emp.employee_number || '');
    setEFirstName(emp.first_name || '');
    setELastName(emp.last_name === '-' ? '' : emp.last_name || '');
    setEEmpEmail(emp.email || '');
    setEEmpPos(emp.position_title || '');
    setEEmpRole((emp.role as UserRole) || 'employee');
    setEEmpBranch(emp.branch_id || branches[0]?.id || '');
    setEEmpDept(emp.department_id || departments[0]?.id || '');
    setEEmpSched(emp.schedule_id || schedules[0]?.id || '');
    setEEmpStatus(emp.employment_status || 'active');
    setEEmpPin('');
    setEEmpPassword('');
    setEEmpFieldEx(Boolean(emp.allow_field_exception));
    setErrorMsg(null);
  };

  const handleSaveEmployeeEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmp) return;
    setErrorMsg(null);
    setStatusMsg(null);
    const cleanEmpNum = eEmpNum.trim();
    if (!/^\d+$/.test(cleanEmpNum)) {
      setErrorMsg('Employee ID / number must contain digits only (e.g. 0001).');
      return;
    }
    if (eEmpPin.trim() && !/^\d{4,6}$/.test(eEmpPin.trim())) {
      setErrorMsg('Kiosk PIN must be 4 to 6 digits only.');
      return;
    }
    try {
      await apiFetch(`/api/employees/${editingEmp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          employeeNumber: cleanEmpNum,
          firstName: eFirstName.trim(),
          lastName: eLastName.trim() || '-',
          email: eEmpEmail.trim(),
          positionTitle: eEmpPos.trim(),
          role: eEmpRole,
          branchId: eEmpBranch,
          departmentId: eEmpDept,
          scheduleId: eEmpSched || undefined,
          employmentStatus: eEmpStatus,
          pin: eEmpPin.trim() || undefined,
          newPassword: eEmpPassword || undefined,
          allowFieldException: eEmpFieldEx,
        }),
      });
      setEditingEmp(null);
      setEEmpPin('');
      setEEmpPassword('');
      setStatusMsg('Employee details updated.');
      loadEmployees();
      loadUsers();
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update employee');
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/employees', {
        method: 'POST',
        body: JSON.stringify({
          employeeNumber: empNum,
          firstName,
          lastName,
          email: empEmail,
          password: empPassword,
          positionTitle: empPos,
          role: empRole,
          departmentId: empDept || departments[0]?.id,
          branchId: empBranch || branches[0]?.id,
          scheduleId: empSched || schedules[0]?.id,
          pin: empPin,
          allowFieldException: empFieldEx,
          faceDescriptor: empFaceData?.descriptor,
          facePhotoUrl: empFaceData?.photoUrl,
        }),
      });
      const hadFace = Boolean(empFaceData);
      setShowEmpForm(false);
      setEmpNum('');
      setFirstName('');
      setLastName('');
      setEmpEmail('');
      setEmpPassword('');
      setEmpPos('');
      setEmpFaceData(null);
      setStatusMsg(hadFace ? 'Employee created with Face ID enrolled.' : 'Employee created.');
      loadEmployees();
      loadUsers();
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to create employee');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setDeleting(true);
    try {
      const endpoint =
        deleteTarget.type === 'user'
          ? `/api/users/${deleteTarget.id}`
          : `/api/employees/${deleteTarget.id}`;
      const res = await apiFetch<{
        ok: boolean;
        deletedCounts?: {
          attendanceRecords?: number;
          flags?: number;
          requests?: number;
          devices?: number;
          notifications?: number;
        };
      }>(endpoint, { method: 'DELETE' });
      const c = res?.deletedCounts;
      const summaryParts: string[] = [];
      if (c?.attendanceRecords) summaryParts.push(`${c.attendanceRecords} attendance log(s)`);
      if (c?.flags) summaryParts.push(`${c.flags} flag(s)`);
      if (c?.requests) summaryParts.push(`${c.requests} request(s)`);
      if (c?.devices) summaryParts.push(`${c.devices} device(s)`);
      const detail = summaryParts.length > 0 ? ` Removed related: ${summaryParts.join(', ')}.` : '';
      setStatusMsg(`Deleted "${deleteTarget.name}" and linked records cleanly.${detail}`);
      if (editingUser?.id === deleteTarget.id) setEditingUser(null);
      if (editingEmp?.id === deleteTarget.id) setEditingEmp(null);
      setDeleteTarget(null);
      await Promise.all([loadUsers(), loadEmployees()]);
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to delete record');
    } finally {
      setDeleting(false);
    }
  };

  const handleToggleFieldException = async (emp: any) => {
    setErrorMsg(null);
    try {
      await apiFetch(`/api/employees/${emp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ allowFieldException: !emp.allow_field_exception }),
      });
      loadEmployees();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update employee');
    }
  };

  const handleAssignEmployeeSchedule = async (emp: any, scheduleId: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch(`/api/employees/${emp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ scheduleId }),
      });
      const schedName = schedules.find((s) => s.id === scheduleId)?.name || 'selected schedule';
      setStatusMsg(`Assigned ${emp.first_name} ${emp.last_name} to "${schedName}". DTR rules updated automatically.`);
      await loadEmployees();
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to assign schedule');
    }
  };

  const handleResetFaceId = async (emp: any) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch(`/api/employees/${emp.id}/face-id`, { method: 'DELETE' });
      setStatusMsg(`Reset Face ID for ${emp.first_name} ${emp.last_name}. They can enroll again anytime.`);
      await loadEmployees();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to reset Face ID');
    }
  };

  const captureCurrentGpsFor = (target: 'add' | 'edit') => {
    if (!navigator.geolocation) {
      setErrorMsg('Geolocation is not supported in this browser.');
      return;
    }
    setErrorMsg(null);
    setDetectingBranchGps(target);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        if (target === 'add') {
          setBrLat(lat);
          setBrLng(lng);
        } else {
          setEditBrLat(lat);
          setEditBrLng(lng);
        }
        setDetectingBranchGps(null);
        setStatusMsg(`Detected current GPS coordinates (${lat}, ${lng}). Save to apply geofence.`);
      },
      () => {
        setDetectingBranchGps(null);
        setErrorMsg('Unable to read GPS location. Allow location permission in your browser settings.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const openEditBranch = (b: any) => {
    setEditingBranchId(b.id);
    setEditBrCode(b.code || '');
    setEditBrName(b.name || '');
    setEditBrAddr(b.address || '');
    setEditBrLat(String(b.latitude ?? 14.5873));
    setEditBrLng(String(b.longitude ?? 121.0615));
    setEditBrRad(Number(b.geofence_radius_meters ?? b.geofenceRadiusMeters ?? 180));
    setAddMapPickActive(false);
    setErrorMsg(null);
  };

  const handleSaveBranchEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranchId) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch(`/api/branches/${editingBranchId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          code: editBrCode,
          name: editBrName,
          address: editBrAddr,
          latitude: Number(editBrLat),
          longitude: Number(editBrLng),
          geofenceRadiusMeters: Number(editBrRad),
        }),
      });
      setEditingBranchId(null);
      setStatusMsg('Branch location and geofence updated.');
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update branch location');
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/branches', {
        method: 'POST',
        body: JSON.stringify({
          code: brCode,
          name: brName,
          address: brAddr,
          latitude: Number(brLat),
          longitude: Number(brLng),
          geofenceRadiusMeters: Number(brRad),
        }),
      });
      setBrCode('');
      setBrName('');
      setBrAddr('');
      setAddMapPickActive(false);
      setStatusMsg('Branch added.');
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to add branch');
    }
  };

  const handleCreateKiosk = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/kiosks', {
        method: 'POST',
        body: JSON.stringify({
          code: kCode,
          name: kName,
          branchId: kBranch || branches[0]?.id,
          locationLabel: kLoc,
        }),
      });
      setKCode('');
      setKName('');
      setKLoc('');
      setStatusMsg('Kiosk registered.');
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to register kiosk');
    }
  };

  const handleCreateDept = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/departments', {
        method: 'POST',
        body: JSON.stringify({ code: dCode, name: dName, branchId: dBranch || null }),
      });
      setDCode('');
      setDName('');
      setStatusMsg('Department added.');
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to add department');
    }
  };

  const toggleWorkingDay = (list: number[], setList: (next: number[]) => void, dayId: number) => {
    if (list.includes(dayId)) {
      if (list.length <= 1) return;
      setList(list.filter((d) => d !== dayId));
    } else {
      setList([...list, dayId]);
    }
  };

  const applySchedulePreset = (mode: 'normal' | 'compressed', target: 'create' | 'edit') => {
    if (mode === 'normal') {
      if (target === 'create') {
        if (!sName.trim()) setSName('Normal Working Schedule (8AM - 5PM)');
        setSType('fixed');
        setSAmIn('08:00');
        setSAmOut('12:00');
        setSPmIn('13:00');
        setSPmOut('17:00');
        setSWorkDays([1, 2, 3, 4, 5]);
        setSCompressed(false);
        setSFridayNormal(false);
        setSFridaySchedId('');
      } else {
        setESchedType('fixed');
        setESchedAmIn('08:00');
        setESchedAmOut('12:00');
        setESchedPmIn('13:00');
        setESchedPmOut('17:00');
        setESchedWorkDays([1, 2, 3, 4, 5]);
        setESchedCompressed(false);
        setESchedFridayNormal(false);
        setESchedFridaySchedId('');
      }
    } else {
      const normalFallback = schedules.find((s) => !s.is_compressed)?.id || '';
      if (target === 'create') {
        if (!sName.trim()) setSName('Compressed Schedule (Mon-Thu 7AM-6PM)');
        setSType('fixed');
        setSAmIn('07:00');
        setSAmOut('12:00');
        setSPmIn('13:00');
        setSPmOut('18:00');
        setSWorkDays([1, 2, 3, 4]);
        setSCompressed(true);
        setSFridayNormal(true);
        setSFridaySchedId(normalFallback);
      } else {
        setESchedType('fixed');
        setESchedAmIn('07:00');
        setESchedAmOut('12:00');
        setESchedPmIn('13:00');
        setESchedPmOut('18:00');
        setESchedWorkDays([1, 2, 3, 4]);
        setESchedCompressed(true);
        setESchedFridayNormal(true);
        setESchedFridaySchedId(normalFallback);
      }
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/schedules', {
        method: 'POST',
        body: JSON.stringify({
          name: sName,
          shiftType: sType,
          amIn: sAmIn,
          amOut: sAmOut || null,
          pmIn: sPmIn || null,
          pmOut: sPmOut,
          startTime: sAmIn,
          endTime: sPmOut,
          workingDays: sWorkDays,
          gracePeriodMinutes: sGrace,
          roundingRuleMinutes: sRounding,
          isCompressed: sCompressed,
          fridayFollowsNormal: sCompressed ? sFridayNormal : false,
          fridayScheduleId: sCompressed && sFridayNormal ? sFridaySchedId || null : null,
        }),
      });
      setSName('');
      setStatusMsg('Work schedule saved permanently.');
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to add work schedule');
    }
  };

  const openEditSchedule = (s: WorkSchedule) => {
    const compressed = Boolean(s.is_compressed);
    setEditingSchedId(s.id);
    setESchedName(s.name);
    setESchedType(s.shift_type);
    setESchedAmIn(s.am_in || s.start_time || '08:00');
    setESchedAmOut(s.am_out ?? '12:00');
    setESchedPmIn(s.pm_in ?? '13:00');
    setESchedPmOut(s.pm_out || s.end_time || '17:00');
    setESchedWorkDays(parseScheduleWorkingDays(s.working_days, compressed ? [1, 2, 3, 4] : [1, 2, 3, 4, 5]));
    setESchedGrace(Number(s.grace_period_minutes ?? 15));
    setESchedRounding(Number(s.rounding_rule_minutes ?? 0));
    setESchedCompressed(compressed);
    setESchedFridayNormal(Boolean(s.friday_follows_normal));
    setESchedFridaySchedId(s.friday_schedule_id || '');
    setErrorMsg(null);
  };

  const handleSaveScheduleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSchedId) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch(`/api/schedules/${editingSchedId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: eSchedName,
          shiftType: eSchedType,
          amIn: eSchedAmIn,
          amOut: eSchedAmOut || null,
          pmIn: eSchedPmIn || null,
          pmOut: eSchedPmOut,
          startTime: eSchedAmIn,
          endTime: eSchedPmOut,
          workingDays: eSchedWorkDays,
          gracePeriodMinutes: eSchedGrace,
          roundingRuleMinutes: eSchedRounding,
          isCompressed: eSchedCompressed,
          fridayFollowsNormal: eSchedCompressed ? eSchedFridayNormal : false,
          fridayScheduleId: eSchedCompressed && eSchedFridayNormal ? eSchedFridaySchedId || null : null,
        }),
      });
      setEditingSchedId(null);
      setStatusMsg('Schedule updated. Late detection and DTR calculations now reflect the new working hours.');
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update schedule');
    }
  };

  const handleDeleteSchedule = async (s: WorkSchedule) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch(`/api/schedules/${s.id}`, { method: 'DELETE' });
      if (editingSchedId === s.id) setEditingSchedId(null);
      setStatusMsg(`Deleted schedule "${s.name}".`);
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to delete schedule');
    }
  };

  const handleCreateHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/holidays', {
        method: 'POST',
        body: JSON.stringify({ holidayDate: hDate, name: hName, holidayType: hType }),
      });
      setHDate('');
      setHName('');
      setStatusMsg('Holiday added.');
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to add holiday');
    }
  };

  const handleSavePolicies = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/policies', {
        method: 'PATCH',
        body: JSON.stringify(polState),
      });
      setStatusMsg('Attendance & payroll policies saved.');
      onRefreshOrg();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save policies');
    }
  };

  const handleCreateBackup = async () => {
    setErrorMsg(null);
    try {
      await apiFetch('/api/backups', { method: 'POST' });
      setStatusMsg('Manual database backup snapshot created and checksummed.');
      loadBackups();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to create backup');
    }
  };

  const handleSyncNow = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setSyncingStorage(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: string; storage?: typeof storageStatus }>('/api/system/sync-now', {
        method: 'POST',
      });
      if (res.storage) setStorageStatus(res.storage);
      setStatusMsg(res.message || 'Database sync completed.');
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to sync with Supabase Cloud.');
    } finally {
      setSyncingStorage(false);
    }
  };

  const handleValidateBackup = async (id: string) => {
    setErrorMsg(null);
    try {
      const res = await apiFetch<{ valid: boolean; recordCount: number; message: string }>(`/api/backups/${id}/validate`, {
        method: 'POST',
      });
      setStatusMsg(`${res.valid ? 'Valid' : 'Invalid'}: ${res.message} (${res.recordCount} records)`);
      loadBackups();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to validate backup');
    }
  };

  const handleRestoreBackup = async (id: string) => {
    setErrorMsg(null);
    try {
      const res = await apiFetch<{ restoredRecords: number }>(`/api/backups/${id}/restore`, { method: 'POST' });
      setStatusMsg(`Database restored successfully (${res.restoredRecords} records).`);
      onRefreshOrg();
      loadBackups();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to restore backup');
    }
  };

  const handleDownloadBackup = async (b: BackupRecord) => {
    const token = getMemorySessionToken();
    const res = await fetch(`/api/backups/${b.id}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = b.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 min-w-0 w-full">
      {statusMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            {statusMsg}
          </span>
          <button onClick={() => setStatusMsg(null)} className="text-xs font-semibold cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button onClick={() => setErrorMsg(null)} className="text-xs font-semibold cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* USER & ROLE PROVISIONING */}
      {section === 'users' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
                <UserCog className="w-5 h-5 text-emerald-700" /> Users &amp; Role-Based Access
              </h2>
              <p className="text-sm text-slate-500">
                {isSuperAdmin
                  ? 'Create and manage System Admin, HR, Manager, and Employee accounts.'
                  : 'Create and manage Manager and Employee accounts.'}
                {' '}Users connect on any device with Company Code{' '}
                <span className="font-mono font-semibold text-emerald-700">{currentUser.companyCode}</span>.
              </p>
            </div>
            <button
              onClick={() => setShowUserForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add User Account
            </button>
          </div>

          {showUserForm && (
            <form onSubmit={handleCreateUser} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs">
              <div className="font-semibold text-sm text-slate-900">Create New User</div>
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Full Name</label>
                  <input
                    required
                    placeholder="e.g. Maria Santos"
                    value={uFullName}
                    onChange={(e) => setUFullName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Work Email</label>
                  <input
                    required
                    type="email"
                    placeholder="user@company.com"
                    value={uEmail}
                    onChange={(e) => setUEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Initial Password (8+ chars)</label>
                  <input
                    required
                    type="password"
                    minLength={8}
                    placeholder="Minimum 8 characters"
                    value={uPassword}
                    onChange={(e) => setUPassword(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-600 mb-1">Role</label>
                  <select
                    value={uRole}
                    onChange={(e) => {
                      const next = e.target.value as UserRole;
                      setURole(next);
                      if (next === 'employee') setULinkEmployee(true);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  >
                    <option value="employee">Employee</option>
                    <option value="manager">Manager (Branch Scoped)</option>
                    {isSuperAdmin && <option value="hr_admin">HR</option>}
                    {isSuperAdmin && <option value="super_admin">System Admin</option>}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-600 mb-1">
                    Branch {uRole === 'manager' || uRole === 'employee' || uLinkEmployee ? '(Required)' : '(Optional)'}
                  </label>
                  <select
                    value={uBranch}
                    onChange={(e) => setUBranch(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  >
                    {!uLinkEmployee && uRole !== 'manager' && uRole !== 'employee' && (
                      <option value="">All Branches</option>
                    )}
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={uRole === 'employee' || uLinkEmployee}
                      disabled={uRole === 'employee'}
                      onChange={(e) => setULinkEmployee(e.target.checked)}
                    />
                    Create attendance &amp; DTR profile
                  </label>
                </div>
              </div>

              {(uRole === 'employee' || uLinkEmployee) && (
                <div className="grid sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Employee ID # (digits only)</label>
                    <input
                      required
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]+"
                      title="Enter digits only (e.g. 0001)"
                      placeholder="e.g. 0001"
                      value={uEmpNum}
                      onChange={(e) => setUEmpNum(e.target.value.replace(/\D/g, ''))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Position Title</label>
                    <input
                      required
                      placeholder="e.g. Payroll Specialist"
                      value={uPos}
                      onChange={(e) => setUPos(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Department</label>
                    <select value={uDept} onChange={(e) => setUDept(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300">
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Work Schedule</label>
                    <select value={uSched} onChange={(e) => setUSched(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300">
                      {schedules.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Kiosk PIN (4-6 digits)</label>
                    <input
                      required
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{4,6}"
                      minLength={4}
                      maxLength={6}
                      value={uPin}
                      onChange={(e) => setUPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                      <input type="checkbox" checked={uFieldEx} onChange={(e) => setUFieldEx(e.target.checked)} />
                      Allow Field Geofence Exception
                    </label>
                  </div>
                  <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      {uFaceData?.photoUrl ? (
                        <img
                          src={uFaceData.photoUrl}
                          alt="Captured face preview"
                          className="w-10 h-10 rounded-lg object-cover border border-emerald-300 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                          <ScanFace className="w-5 h-5 text-slate-400" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800">
                          {uFaceData ? 'Face ID captured (ready to save)' : 'Face ID Registration (Optional)'}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Supports front &amp; back camera to enroll this employee now.
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setLocalFaceModalFor('user')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-semibold cursor-pointer"
                      >
                        <ScanFace className="w-3.5 h-3.5" />
                        {uFaceData ? 'Re-capture Face ID' : 'Register Face ID'}
                      </button>
                      {uFaceData && (
                        <button
                          type="button"
                          onClick={() => setUFaceData(null)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 hover:text-red-600 font-medium cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowUserForm(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white font-semibold cursor-pointer"
                >
                  Create User Account
                </button>
              </div>
            </form>
          )}

          {editingUser && (
            <form onSubmit={handleSaveUserEdit} className="bg-white rounded-2xl border border-emerald-300 p-4 sm:p-5 space-y-4 text-xs shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 truncate">Manage User: {editingUser.full_name}</h3>
                  <p className="text-slate-500 truncate">{editingUser.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="text-slate-500 hover:text-slate-800 font-medium cursor-pointer shrink-0"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Full Name</label>
                  <input
                    required
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-600 mb-1">Work Email</label>
                  <input
                    required
                    type="email"
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-600 mb-1">Role</label>
                  <select
                    value={editRole}
                    onChange={(e) => {
                      const next = e.target.value as UserRole;
                      setEditRole(next);
                      if (next === 'employee') setEditLinkEmp(true);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  >
                    <option value="employee">Employee</option>
                    <option value="manager">Manager</option>
                    {(isSuperAdmin || editRole === 'hr_admin') && <option value="hr_admin">HR</option>}
                    {(isSuperAdmin || editRole === 'super_admin') && <option value="super_admin">System Admin</option>}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-600 mb-1">Assigned Branch</label>
                  <select
                    value={editBranch}
                    onChange={(e) => setEditBranch(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  >
                    {editRole !== 'manager' && !editingUser.employee_id && !editLinkEmp && <option value="">All Branches</option>}
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-600 mb-1">Reset Password (optional)</label>
                  <input
                    type="password"
                    minLength={8}
                    placeholder="Leave blank to keep current"
                    value={editNewPassword}
                    onChange={(e) => setEditNewPassword(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>

                {!editingUser.employee_id && (
                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editRole === 'employee' || editLinkEmp}
                        disabled={editRole === 'employee'}
                        onChange={(e) => setEditLinkEmp(e.target.checked)}
                      />
                      Create attendance &amp; DTR profile
                    </label>
                  </div>
                )}

                {(editingUser.employee_id || editRole === 'employee' || editLinkEmp) && (
                  <>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Employee ID # (digits only)</label>
                      <input
                        required={Boolean(editingUser.employee_id)}
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]+"
                        title="Enter digits only (e.g. 0001)"
                        placeholder="e.g. 0001"
                        value={editEmpNum}
                        onChange={(e) => setEditEmpNum(e.target.value.replace(/\D/g, ''))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                      {editEmpNum && !/^\d+$/.test(editEmpNum) && (
                        <p className="text-[11px] text-amber-700 mt-1">Current ID contains non-digits. Please enter numbers only (e.g. 0001).</p>
                      )}
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Position Title</label>
                      <input
                        placeholder="e.g. IT Technician"
                        value={editPos}
                        onChange={(e) => setEditPos(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Department</label>
                      <select value={editDept} onChange={(e) => setEditDept(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300">
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Schedule</label>
                      <select value={editSched} onChange={(e) => setEditSched(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300">
                        {schedules.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Employment Status</label>
                      <select value={editEmpStatus} onChange={(e) => setEditEmpStatus(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300">
                        <option value="active">Active</option>
                        <option value="on_leave">On Leave</option>
                        <option value="suspended">Suspended</option>
                        <option value="resigned">Resigned</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Reset Kiosk PIN (optional)</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]{4,6}"
                        maxLength={6}
                        placeholder="4-6 digits (leave blank to keep)"
                        value={editPin}
                        onChange={(e) => setEditPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div className="flex items-end pb-2 sm:col-span-2 lg:col-span-3">
                      <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                        <input type="checkbox" checked={editFieldEx} onChange={(e) => setEditFieldEx(e.target.checked)} />
                        Allow Field Geofence Exception
                      </label>
                    </div>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <label className="flex items-center gap-2 text-slate-700 font-medium cursor-pointer">
                  <input type="checkbox" checked={editActive} onChange={(e) => setEditActive(e.target.checked)} />
                  Account Active (uncheck to suspend access)
                </label>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white font-semibold cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Save Changes
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200 w-full min-w-0 overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-3 px-4 font-semibold">User</th>
                  <th className="py-3 px-4 font-semibold">Role</th>
                  <th className="py-3 px-4 font-semibold">Branch · Attendance Profile</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => {
                  const canManageTarget = isSuperAdmin || !['super_admin', 'hr_admin'].includes(u.role);
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{u.full_name}</div>
                        <div className="font-mono text-slate-500">{u.email}</div>
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-800">{ROLE_DISPLAY[u.role]}</td>
                      <td className="py-3 px-4 text-slate-600">
                        <div>{u.branch_name || 'All Branches'}</div>
                        <div className="text-[11px] text-slate-400">
                          {u.employee_id ? `#${u.employee_number} · ${u.department_name || ''} · ${u.schedule_name || ''}` : 'Console account only'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className={u.is_active ? 'text-emerald-700 font-semibold' : 'text-red-600 font-semibold'}>
                          {u.is_active ? 'Active' : 'Suspended'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {canManageTarget ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditUser(u)}
                              className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
                            >
                              Edit / Reset Password
                            </button>
                            {isSuperAdmin && u.id !== currentUser.id && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDeleteTarget({
                                    type: 'user',
                                    id: u.id,
                                    name: u.full_name,
                                    subtitle: `${ROLE_DISPLAY[u.role]} · ${u.email}`,
                                    hasEmployee: Boolean(u.employee_id),
                                  })
                                }
                                title={`Delete ${u.full_name} and all related records`}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50 font-medium cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">System Admin only</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ORGANIZATION MANAGEMENT */}
      {section === 'org' && (
        <div className="space-y-5 min-w-0 w-full">
          <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 min-w-0">
            <div className="min-w-0">
              <h2 className="text-xl font-bold text-slate-900">Organization Setup</h2>
              <p className="text-sm text-slate-500">
                Manage employees, branches, geofences, departments, work schedules, kiosks, and holidays.
              </p>
            </div>
            <div className="w-full xl:w-auto max-w-full overflow-x-auto">
              <div className="inline-flex sm:flex sm:flex-wrap gap-1 p-1 bg-slate-200/70 rounded-xl min-w-0">
                {(
                  [
                    { id: 'employees', label: 'Employees' },
                    { id: 'branches', label: 'Branches & Kiosks' },
                    { id: 'departments', label: 'Departments' },
                    { id: 'schedules', label: 'Work Schedules' },
                    { id: 'holidays', label: 'Holidays' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setOrgTab(t.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      orgTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {orgTab === 'employees' && (
            <div className="space-y-4">
              <div className="flex justify-end">
                <button
                  onClick={() => setShowEmpForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#064E3B] text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Add Employee
                </button>
              </div>

              {showEmpForm && (
                <form onSubmit={handleCreateEmployee} className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  <input
                    required
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]+"
                    title="Enter digits only (e.g. 0001)"
                    placeholder="Emp ID # (digits only, e.g. 0001)"
                    value={empNum}
                    onChange={(e) => setEmpNum(e.target.value.replace(/\D/g, ''))}
                    className="px-3 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                  <input required placeholder="First Name" value={firstName} onChange={(e) => setFirstName(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300" />
                  <input required placeholder="Last Name" value={lastName} onChange={(e) => setLastName(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300" />
                  <input required type="email" placeholder="Work Email" value={empEmail} onChange={(e) => setEmpEmail(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300" />
                  <input required type="password" minLength={8} placeholder="Initial Password (8+ chars)" value={empPassword} onChange={(e) => setEmpPassword(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300" />
                  <input required placeholder="Position Title" value={empPos} onChange={(e) => setEmpPos(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300" />
                  <select value={empRole} onChange={(e) => setEmpRole(e.target.value as UserRole)} className="px-3 py-2 rounded-lg border border-slate-300">
                    <option value="employee">Employee</option>
                    <option value="manager">Manager</option>
                    {isSuperAdmin && <option value="hr_admin">HR</option>}
                    {isSuperAdmin && <option value="super_admin">System Admin</option>}
                  </select>
                  <select value={empBranch} onChange={(e) => setEmpBranch(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300">
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                  <select value={empDept} onChange={(e) => setEmpDept(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300">
                    {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                  <select value={empSched} onChange={(e) => setEmpSched(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300">
                    {schedules.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                  <input
                    required
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{4,6}"
                    minLength={4}
                    maxLength={6}
                    placeholder="Kiosk PIN (4-6 digits)"
                    value={empPin}
                    onChange={(e) => setEmpPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="px-3 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                  <label className="flex items-center gap-2 text-slate-700">
                    <input type="checkbox" checked={empFieldEx} onChange={(e) => setEmpFieldEx(e.target.checked)} />
                    Allow Field Geofence Exception
                  </label>
                  <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      {empFaceData?.photoUrl ? (
                        <img
                          src={empFaceData.photoUrl}
                          alt="Captured face preview"
                          className="w-10 h-10 rounded-lg object-cover border border-emerald-300 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                          <ScanFace className="w-5 h-5 text-slate-400" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800">
                          {empFaceData ? 'Face ID captured (ready to save)' : 'Face ID Registration (Optional)'}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Capture 3 angles using either the front or back camera before saving.
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setLocalFaceModalFor('emp')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-semibold cursor-pointer"
                      >
                        <ScanFace className="w-3.5 h-3.5" />
                        {empFaceData ? 'Re-capture Face ID' : 'Register Face ID'}
                      </button>
                      {empFaceData && (
                        <button
                          type="button"
                          onClick={() => setEmpFaceData(null)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 hover:text-red-600 font-medium cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  <button type="submit" className="sm:col-span-2 lg:col-span-3 px-4 py-2 rounded-lg bg-[#064E3B] text-white font-semibold cursor-pointer">
                    Save Employee
                  </button>
                </form>
              )}

              {editingEmp && (
                <form onSubmit={handleSaveEmployeeEdit} className="bg-white rounded-2xl border border-emerald-300 p-4 sm:p-5 space-y-4 text-xs shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-slate-900 truncate">Edit Employee: {editingEmp.first_name} {editingEmp.last_name}</h3>
                      <p className="text-slate-500 font-mono truncate">#{editingEmp.employee_number} · {editingEmp.email}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingEmp(null)}
                      className="text-slate-500 hover:text-slate-800 font-medium cursor-pointer shrink-0"
                    >
                      Close
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Employee ID # (digits only)</label>
                      <input
                        required
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]+"
                        title="Enter digits only (e.g. 0001)"
                        placeholder="e.g. 0001"
                        value={eEmpNum}
                        onChange={(e) => setEEmpNum(e.target.value.replace(/\D/g, ''))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">First Name</label>
                      <input required value={eFirstName} onChange={(e) => setEFirstName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Last Name</label>
                      <input value={eLastName} onChange={(e) => setELastName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Work Email</label>
                      <input required type="email" value={eEmpEmail} onChange={(e) => setEEmpEmail(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Position Title</label>
                      <input required value={eEmpPos} onChange={(e) => setEEmpPos(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Role</label>
                      <select value={eEmpRole} onChange={(e) => setEEmpRole(e.target.value as UserRole)} className="w-full px-3 py-2 rounded-lg border border-slate-300">
                        <option value="employee">Employee</option>
                        <option value="manager">Manager</option>
                        {(isSuperAdmin || eEmpRole === 'hr_admin') && <option value="hr_admin">HR</option>}
                        {(isSuperAdmin || eEmpRole === 'super_admin') && <option value="super_admin">System Admin</option>}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Branch</label>
                      <select value={eEmpBranch} onChange={(e) => setEEmpBranch(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300">
                        {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Department</label>
                      <select value={eEmpDept} onChange={(e) => setEEmpDept(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300">
                        {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Work Schedule</label>
                      <select value={eEmpSched} onChange={(e) => setEEmpSched(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300">
                        {schedules.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Employment Status</label>
                      <select value={eEmpStatus} onChange={(e) => setEEmpStatus(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300">
                        <option value="active">Active</option>
                        <option value="on_leave">On Leave</option>
                        <option value="suspended">Suspended</option>
                        <option value="resigned">Resigned</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Reset Kiosk PIN (optional)</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]{4,6}"
                        maxLength={6}
                        placeholder="4-6 digits (blank to keep)"
                        value={eEmpPin}
                        onChange={(e) => setEEmpPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Reset Password (optional)</label>
                      <input
                        type="password"
                        minLength={8}
                        placeholder="Leave blank to keep current"
                        value={eEmpPassword}
                        onChange={(e) => setEEmpPassword(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                    <label className="flex items-center gap-2 text-slate-700 font-medium cursor-pointer">
                      <input type="checkbox" checked={eEmpFieldEx} onChange={(e) => setEEmpFieldEx(e.target.checked)} />
                      Allow Field Geofence Exception
                    </label>
                    <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white font-semibold cursor-pointer">
                      <Pencil className="w-3.5 h-3.5" />
                      Save Employee Changes
                    </button>
                  </div>
                </form>
              )}

              <div className="bg-white rounded-2xl border border-slate-200 w-full min-w-0 overflow-x-auto">
                <table className="w-full min-w-[920px] text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Employee</th>
                      <th className="py-3 px-4 font-semibold">Role · Position</th>
                      <th className="py-3 px-4 font-semibold">Branch · Dept</th>
                      <th className="py-3 px-4 font-semibold">Schedule</th>
                      <th className="py-3 px-4 font-semibold">Face ID</th>
                      <th className="py-3 px-4 font-semibold text-right">Field Exception</th>
                      <th className="py-3 px-4 font-semibold text-right">Manage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {employees.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500">
                          No employees registered yet.
                        </td>
                      </tr>
                    ) : (
                      employees.map((emp) => {
                        const canEditEmp = isSuperAdmin || !['super_admin', 'hr_admin'].includes(String(emp.role || ''));
                        return (
                          <tr key={emp.id} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900">{emp.first_name} {emp.last_name}</div>
                              <div className="font-mono text-slate-500">#{emp.employee_number} · {emp.email}</div>
                            </td>
                            <td className="py-3 px-4 text-slate-700">
                              {ROLE_DISPLAY[(emp.role as UserRole) || 'employee']} · {emp.position_title}
                            </td>
                            <td className="py-3 px-4 text-slate-700">
                              {emp.branch_name} · {emp.department_name}
                            </td>
                            <td className="py-3 px-4 text-slate-700">
                              <select
                                aria-label={`Schedule for ${emp.first_name} ${emp.last_name}`}
                                value={emp.schedule_id || ''}
                                onChange={(e) => handleAssignEmployeeSchedule(emp, e.target.value)}
                                className="w-full sm:w-auto sm:max-w-[230px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 font-medium cursor-pointer"
                              >
                                {schedules.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="flex flex-col gap-1">
                                <span
                                  className={`text-xs font-semibold ${
                                    emp.face_enrolled ? 'text-emerald-700' : 'text-slate-500'
                                  }`}
                                >
                                  {emp.face_enrolled ? 'Enrolled' : 'Not enrolled'}
                                </span>
                                {canEditEmp && (
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setFaceTargetEmp(emp)}
                                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                                    >
                                      <ScanFace className="w-3 h-3" />
                                      {emp.face_enrolled ? 'Re-enroll' : 'Enroll'}
                                    </button>
                                    {Boolean(emp.face_enrolled) && (
                                      <button
                                        type="button"
                                        onClick={() => handleResetFaceId(emp)}
                                        className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                                      >
                                        Reset
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <button
                                onClick={() => handleToggleFieldException(emp)}
                                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                                  emp.allow_field_exception
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {emp.allow_field_exception ? 'Granted' : 'Office Only'}
                              </button>
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              {canEditEmp ? (
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openEditEmployee(emp)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    Edit
                                  </button>
                                  {emp.profile_id !== currentUser.id && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setDeleteTarget({
                                          type: 'employee',
                                          id: emp.id,
                                          name: `${emp.first_name} ${emp.last_name}`.trim(),
                                          subtitle: `#${emp.employee_number} · ${emp.email}`,
                                          hasEmployee: true,
                                        })
                                      }
                                      title={`Delete ${emp.first_name} ${emp.last_name} and all related records`}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50 font-medium cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      Delete
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">Admin only</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {orgTab === 'branches' && (
            <div className="space-y-6">
              <BranchGeofenceMap
                branches={branches}
                selectedBranchId="all"
                title="Headquarter, Branches & Geofence Map"
                subtitle="Inspect branch coordinates and allowed clock-in range, or pick coordinates directly on the map"
                heightClassName="h-[320px] sm:h-[380px]"
                draftPreview={
                  editingBranchId
                    ? {
                        id: editingBranchId,
                        code: editBrCode || 'EDIT',
                        name: editBrName || 'Editing Branch',
                        address: editBrAddr,
                        latitude: Number(editBrLat),
                        longitude: Number(editBrLng),
                        geofenceRadiusMeters: Number(editBrRad),
                        mode: 'edit',
                      }
                    : addMapPickActive
                      ? {
                          id: '__draft_new_branch__',
                          code: brCode || 'NEW',
                          name: brName || 'New Branch',
                          address: brAddr,
                          latitude: Number(brLat),
                          longitude: Number(brLng),
                          geofenceRadiusMeters: Number(brRad),
                          mode: 'add',
                        }
                      : null
                }
                pickModeLabel={
                  editingBranchId
                    ? 'Editing branch: click anywhere on the map to move its GPS pin, or adjust Latitude / Longitude / Radius below to preview the geofence live.'
                    : addMapPickActive
                      ? 'Adding new branch: click anywhere on the map to set the coordinates and preview the geofence range.'
                      : null
                }
                onPickCoordinates={
                  editingBranchId
                    ? (lat, lng) => {
                        setEditBrLat(lat.toFixed(6));
                        setEditBrLng(lng.toFixed(6));
                      }
                    : addMapPickActive
                      ? (lat, lng) => {
                          setBrLat(lat.toFixed(6));
                          setBrLng(lng.toFixed(6));
                        }
                      : undefined
                }
              />

              <div className="grid lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-emerald-700" /> Branches &amp; Geofences
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Set the exact office GPS coordinates and allowed radius (meters) for each branch so employees can clock in without geofence blocks.
                  </p>
                </div>

                <div className="divide-y divide-slate-100 text-xs">
                  {branches.map((b: any) => (
                    <div key={b.id} className="py-3 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="font-semibold text-slate-900">{b.name} ({b.code})</div>
                          <div className="text-slate-500">{b.address}</div>
                        </div>
                        <div className="text-right font-mono text-slate-600 space-y-1">
                          <div>{Number(b.latitude).toFixed(5)}, {Number(b.longitude).toFixed(5)}</div>
                          <div>Radius: {b.geofence_radius_meters ?? b.geofenceRadiusMeters}m</div>
                          <button
                            type="button"
                            onClick={() => openEditBranch(b)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 font-sans font-semibold cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" /> Edit GPS / Radius
                          </button>
                        </div>
                      </div>

                      {editingBranchId === b.id && (
                        <form onSubmit={handleSaveBranchEdit} className="p-3.5 rounded-xl bg-slate-50 border border-emerald-300 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                          <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pb-1">
                            <span className="font-semibold text-slate-800">Update Branch Location</span>
                            <button
                              type="button"
                              disabled={detectingBranchGps === 'edit'}
                              onClick={() => captureCurrentGpsFor('edit')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-700 hover:bg-emerald-600 text-white font-medium cursor-pointer"
                            >
                              <MapPin className="w-3.5 h-3.5" />
                              {detectingBranchGps === 'edit' ? 'Detecting GPS…' : 'Use My Current GPS'}
                            </button>
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-0.5">Code</label>
                            <input required value={editBrCode} onChange={(e) => setEditBrCode(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white" />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-0.5">Branch Name</label>
                            <input required value={editBrName} onChange={(e) => setEditBrName(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white" />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] text-slate-600 mb-0.5">Address</label>
                            <input required value={editBrAddr} onChange={(e) => setEditBrAddr(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white" />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-0.5">Latitude</label>
                            <input required type="number" step="any" value={editBrLat} onChange={(e) => setEditBrLat(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono" />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-0.5">Longitude</label>
                            <input required type="number" step="any" value={editBrLng} onChange={(e) => setEditBrLng(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono" />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-0.5">Radius (meters)</label>
                            <input required type="number" min={20} value={editBrRad} onChange={(e) => setEditBrRad(Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono" />
                          </div>
                          <div className="flex items-end gap-2">
                            <button type="submit" className="flex-1 px-3 py-1.5 rounded-lg bg-[#064E3B] text-white font-semibold cursor-pointer">
                              Save Location
                            </button>
                            <button type="button" onClick={() => setEditingBranchId(null)} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 cursor-pointer">
                              Cancel
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  ))}
                </div>

                <form onSubmit={handleCreateBranch} className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-700">Add New Branch</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingBranchId(null);
                          setAddMapPickActive((v) => !v);
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-medium cursor-pointer ${
                          addMapPickActive
                            ? 'border-amber-400 bg-amber-50 text-amber-900'
                            : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <MapPin className="w-3.5 h-3.5 text-amber-600" />
                        {addMapPickActive ? 'Picking on map…' : 'Pick on Map'}
                      </button>
                      <button
                        type="button"
                        disabled={detectingBranchGps === 'add'}
                        onClick={() => captureCurrentGpsFor('add')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                        {detectingBranchGps === 'add' ? 'Detecting GPS…' : 'Use My Current GPS'}
                      </button>
                    </div>
                  </div>
                  <input required placeholder="Code (e.g. BGC-01)" value={brCode} onChange={(e) => setBrCode(e.target.value)} className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300" />
                  <input required placeholder="Branch Name" value={brName} onChange={(e) => setBrName(e.target.value)} className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300" />
                  <input required placeholder="Address" value={brAddr} onChange={(e) => setBrAddr(e.target.value)} className="sm:col-span-2 w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300" />
                  <input required type="number" step="any" placeholder="Latitude" value={brLat} onChange={(e) => setBrLat(e.target.value)} className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300 font-mono" />
                  <input required type="number" step="any" placeholder="Longitude" value={brLng} onChange={(e) => setBrLng(e.target.value)} className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300 font-mono" />
                  <input required type="number" min={20} placeholder="Radius (m)" value={brRad} onChange={(e) => setBrRad(Number(e.target.value))} className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300 font-mono" />
                  <button type="submit" className="px-3 py-2 rounded-lg bg-[#064E3B] text-white font-semibold cursor-pointer">
                    Add Branch
                  </button>
                </form>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4 min-w-0">
                <h3 className="text-base font-bold text-slate-900">Registered Kiosks</h3>
                <div className="divide-y divide-slate-100 text-xs">
                  {kiosks.map((k: any) => (
                    <div key={k.id} className="py-3 flex flex-wrap items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 break-words">{k.name} ({k.code})</div>
                        <div className="text-slate-500 break-words">{k.branch_name} · {k.location_label}</div>
                      </div>
                      <span className="text-emerald-700 font-medium shrink-0">Active</span>
                    </div>
                  ))}
                </div>
                <form onSubmit={handleCreateKiosk} className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <input required placeholder="Code (KIOSK-04)" value={kCode} onChange={(e) => setKCode(e.target.value)} className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300" />
                  <input required placeholder="Kiosk Name" value={kName} onChange={(e) => setKName(e.target.value)} className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300" />
                  <select value={kBranch} onChange={(e) => setKBranch(e.target.value)} className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300">
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                  <input required placeholder="Location Label" value={kLoc} onChange={(e) => setKLoc(e.target.value)} className="w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300" />
                  <button type="submit" className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#064E3B] text-white font-semibold cursor-pointer">
                    Register Kiosk
                  </button>
                </form>
              </div>
              </div>
            </div>
          )}

          {orgTab === 'departments' && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-700" /> Departments
              </h3>
              <div className="divide-y divide-slate-100 text-xs">
                {departments.map((d: any) => (
                  <div key={d.id} className="py-3 flex justify-between">
                    <span className="font-semibold text-slate-900">{d.name} ({d.code})</span>
                    <span className="text-slate-500">{d.branch_name || 'All Branches'}</span>
                  </div>
                ))}
              </div>
              <form onSubmit={handleCreateDept} className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:flex-wrap gap-2 text-xs">
                <input required placeholder="Code (MKT)" value={dCode} onChange={(e) => setDCode(e.target.value)} className="w-full sm:w-28 min-w-0 px-3 py-2 rounded-lg border border-slate-300" />
                <input required placeholder="Department Name" value={dName} onChange={(e) => setDName(e.target.value)} className="w-full sm:flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-300" />
                <select value={dBranch} onChange={(e) => setDBranch(e.target.value)} className="w-full sm:w-auto min-w-0 px-3 py-2 rounded-lg border border-slate-300">
                  <option value="">All Branches</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
                <button type="submit" className="w-full sm:w-auto px-4 py-2 rounded-lg bg-[#064E3B] text-white font-semibold cursor-pointer">
                  Add Department
                </button>
              </form>
            </div>
          )}

          {orgTab === 'schedules' && (
            <div className="space-y-6">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">Admin Schedule Settings</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Configure Normal (Mon–Fri) and Compressed (Mon–Thu + Friday Normal) working hours, morning/afternoon sessions, working days, and grace periods. Changes apply immediately to all assigned employees and DTR late detection.
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  {schedules.map((s) => {
                    const amIn = s.am_in || s.start_time;
                    const amOut = s.am_out || null;
                    const pmIn = s.pm_in || null;
                    const pmOut = s.pm_out || s.end_time;
                    const workDays = parseScheduleWorkingDays(s.working_days, s.is_compressed ? [1, 2, 3, 4] : [1, 2, 3, 4, 5]);
                    const isComp = Boolean(s.is_compressed);
                    const friNormal = Boolean(s.friday_follows_normal);
                    const friTarget = schedules.find((x) => x.id === s.friday_schedule_id) || schedules.find((x) => !x.is_compressed);

                    return (
                      <div key={s.id} className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/40">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-slate-900">{s.name}</span>
                              <span
                                className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                                  isComp
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                }`}
                              >
                                {isComp ? 'Compressed Workweek' : s.shift_type === 'fixed' ? 'Normal / Fixed' : s.shift_type}
                              </span>
                              <span className="text-[11px] font-mono text-slate-600">
                                {computeScheduleHoursLabel(amIn, amOut, pmIn, pmOut)}
                              </span>
                            </div>

                            <div className="text-xs text-slate-700 font-mono flex flex-wrap items-center gap-x-4 gap-y-1">
                              <span>
                                <strong className="font-sans text-slate-500">AM:</strong> {format12Hour(amIn)} – {format12Hour(amOut)}
                              </span>
                              <span>
                                <strong className="font-sans text-slate-500">PM:</strong> {format12Hour(pmIn)} – {format12Hour(pmOut)}
                              </span>
                              <span className="font-sans text-slate-500">
                                Grace: <strong className="font-mono text-slate-800">{s.grace_period_minutes}m</strong> · Rounding:{' '}
                                <strong className="font-mono text-slate-800">{s.rounding_rule_minutes}m</strong>
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              {WEEK_DAYS.map((d) => {
                                const active = workDays.includes(d.id);
                                return (
                                  <span
                                    key={d.id}
                                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                      active
                                        ? 'bg-[#064E3B] text-white'
                                        : 'bg-slate-100 text-slate-400'
                                    }`}
                                  >
                                    {d.short}
                                  </span>
                                );
                              })}
                              {isComp && friNormal && (
                                <span className="text-[11px] text-emerald-700 font-medium ml-1">
                                  · Friday follows {friTarget ? friTarget.name : 'Normal Schedule'}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditSchedule(s)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" /> Edit Schedule
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSchedule(s)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-xs font-semibold text-red-600 cursor-pointer"
                              title="Delete schedule"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {editingSchedId === s.id && (
                          <form onSubmit={handleSaveScheduleEdit} className="mt-3 p-4 rounded-xl bg-white border border-emerald-300 space-y-4 text-xs shadow-sm">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-bold text-sm text-slate-900">Edit Work Schedule</span>
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => applySchedulePreset('normal', 'edit')}
                                  className="px-2.5 py-1 rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium cursor-pointer"
                                >
                                  Reset to Normal (8–12 / 1–5)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => applySchedulePreset('compressed', 'edit')}
                                  className="px-2.5 py-1 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[11px] font-medium text-amber-900 cursor-pointer"
                                >
                                  Reset to Compressed (7–12 / 1–6)
                                </button>
                              </div>
                            </div>

                            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                              <div className="sm:col-span-2">
                                <label className="block font-medium text-slate-600 mb-1">Schedule Name</label>
                                <input
                                  required
                                  value={eSchedName}
                                  onChange={(e) => setESchedName(e.target.value)}
                                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                                />
                              </div>
                              <div>
                                <label className="block font-medium text-slate-600 mb-1">Shift Type</label>
                                <select
                                  value={eSchedType}
                                  onChange={(e) => setESchedType(e.target.value as any)}
                                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                                >
                                  <option value="fixed">Fixed</option>
                                  <option value="flexi">Flexi</option>
                                  <option value="split">Split</option>
                                  <option value="night">Night</option>
                                </select>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="block font-medium text-slate-600 mb-1">Grace (min)</label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={eSchedGrace}
                                    onChange={(e) => setESchedGrace(Number(e.target.value))}
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                                  />
                                </div>
                                <div>
                                  <label className="block font-medium text-slate-600 mb-1">Rounding (m)</label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={eSchedRounding}
                                    onChange={(e) => setESchedRounding(Number(e.target.value))}
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                                  />
                                </div>
                              </div>

                              <div>
                                <label className="block font-medium text-slate-600 mb-1">AM Time In</label>
                                <input
                                  required
                                  type="time"
                                  value={eSchedAmIn}
                                  onChange={(e) => setESchedAmIn(e.target.value)}
                                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                                />
                              </div>
                              <div>
                                <label className="block font-medium text-slate-600 mb-1">AM Time Out (Lunch)</label>
                                <input
                                  type="time"
                                  value={eSchedAmOut}
                                  onChange={(e) => setESchedAmOut(e.target.value)}
                                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                                />
                              </div>
                              <div>
                                <label className="block font-medium text-slate-600 mb-1">PM Time In</label>
                                <input
                                  type="time"
                                  value={eSchedPmIn}
                                  onChange={(e) => setESchedPmIn(e.target.value)}
                                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                                />
                              </div>
                              <div>
                                <label className="block font-medium text-slate-600 mb-1">PM Time Out</label>
                                <input
                                  required
                                  type="time"
                                  value={eSchedPmOut}
                                  onChange={(e) => setESchedPmOut(e.target.value)}
                                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                                />
                              </div>
                            </div>

                            <div className="space-y-2">
                              <label className="block font-medium text-slate-600">Working Days</label>
                              <div className="flex flex-wrap gap-2">
                                {WEEK_DAYS.map((d) => {
                                  const active = eSchedWorkDays.includes(d.id);
                                  return (
                                    <button
                                      key={d.id}
                                      type="button"
                                      onClick={() => toggleWorkingDay(eSchedWorkDays, setESchedWorkDays, d.id)}
                                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                                        active
                                          ? 'bg-[#064E3B] border-[#064E3B] text-white'
                                          : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                                      }`}
                                    >
                                      {d.short}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-slate-100">
                              <label className="flex items-center gap-2 text-slate-700 font-medium cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={eSchedCompressed}
                                  onChange={(e) => setESchedCompressed(e.target.checked)}
                                />
                                Compressed Workweek Schedule
                              </label>
                              {eSchedCompressed && (
                                <>
                                  <label className="flex items-center gap-2 text-slate-700 font-medium cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={eSchedFridayNormal}
                                      onChange={(e) => setESchedFridayNormal(e.target.checked)}
                                    />
                                    Friday follows Normal Schedule
                                  </label>
                                  {eSchedFridayNormal && (
                                    <select
                                      value={eSchedFridaySchedId}
                                      onChange={(e) => setESchedFridaySchedId(e.target.value)}
                                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                                    >
                                      <option value="">Auto-match Company Normal Schedule</option>
                                      {schedules
                                        .filter((x) => x.id !== s.id)
                                        .map((x) => (
                                          <option key={x.id} value={x.id}>
                                            Friday: {x.name}
                                          </option>
                                        ))}
                                    </select>
                                  )}
                                </>
                              )}
                            </div>

                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingSchedId(null)}
                                className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 font-medium cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="px-4 py-2 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white font-semibold cursor-pointer"
                              >
                                Save Schedule
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Create New Schedule Form */}
              <form onSubmit={handleCreateSchedule} className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">Add New Work Schedule</h4>
                    <p className="text-xs text-slate-500">Define morning/afternoon windows and working days, or start from a preset.</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => applySchedulePreset('normal', 'create')}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 font-medium text-slate-700 cursor-pointer"
                    >
                      Load Normal (8–5) Preset
                    </button>
                    <button
                      type="button"
                      onClick={() => applySchedulePreset('compressed', 'create')}
                      className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 font-medium text-amber-900 cursor-pointer"
                    >
                      Load Compressed (Mon–Thu 7–6) Preset
                    </button>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-600 mb-1">Schedule Name</label>
                    <input
                      required
                      placeholder="e.g. Normal Schedule or Compressed Shift"
                      value={sName}
                      onChange={(e) => setSName(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Shift Type</label>
                    <select value={sType} onChange={(e) => setSType(e.target.value as any)} className="w-full px-3 py-2 rounded-lg border border-slate-300">
                      <option value="fixed">Fixed</option>
                      <option value="flexi">Flexi</option>
                      <option value="split">Split</option>
                      <option value="night">Night</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Grace (min)</label>
                      <input
                        type="number"
                        min={0}
                        value={sGrace}
                        onChange={(e) => setSGrace(Number(e.target.value))}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Rounding (m)</label>
                      <input
                        type="number"
                        min={0}
                        value={sRounding}
                        onChange={(e) => setSRounding(Number(e.target.value))}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-600 mb-1">AM Time In</label>
                    <input required type="time" value={sAmIn} onChange={(e) => setSAmIn(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">AM Time Out (Lunch)</label>
                    <input type="time" value={sAmOut} onChange={(e) => setSAmOut(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">PM Time In</label>
                    <input type="time" value={sPmIn} onChange={(e) => setSPmIn(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">PM Time Out</label>
                    <input required type="time" value={sPmOut} onChange={(e) => setSPmOut(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono" />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block font-medium text-slate-600">Working Days</label>
                  <div className="flex flex-wrap gap-2">
                    {WEEK_DAYS.map((d) => {
                      const active = sWorkDays.includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => toggleWorkingDay(sWorkDays, setSWorkDays, d.id)}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                            active
                              ? 'bg-[#064E3B] border-[#064E3B] text-white'
                              : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {d.short}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="flex items-center gap-2 text-slate-700 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sCompressed}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setSCompressed(checked);
                          if (checked) setSFridayNormal(true);
                        }}
                      />
                      Compressed Workweek Schedule
                    </label>
                    {sCompressed && (
                      <>
                        <label className="flex items-center gap-2 text-slate-700 font-medium cursor-pointer">
                          <input
                            type="checkbox"
                            checked={sFridayNormal}
                            onChange={(e) => setSFridayNormal(e.target.checked)}
                          />
                          Friday follows Normal Schedule
                        </label>
                        {sFridayNormal && (
                          <select
                            value={sFridaySchedId}
                            onChange={(e) => setSFridaySchedId(e.target.value)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                          >
                            <option value="">Auto-match Company Normal Schedule</option>
                            {schedules.map((x) => (
                              <option key={x.id} value={x.id}>
                                Friday: {x.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </>
                    )}
                  </div>

                  <button type="submit" className="px-5 py-2.5 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white font-semibold cursor-pointer">
                    Create Schedule
                  </button>
                </div>
              </form>
            </div>
          )}

          {orgTab === 'holidays' && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <h3 className="text-base font-bold text-slate-900">Holidays Calendar</h3>
              <div className="divide-y divide-slate-100 text-xs">
                {holidays.map((h: any) => (
                  <div key={h.id} className="py-2.5 flex items-center justify-between">
                    <div>
                      <span className="font-mono font-semibold text-slate-900 mr-3">{h.holiday_date ?? h.holidayDate}</span>
                      <span className="text-slate-800 font-medium">{h.name}</span>
                      <span className="text-slate-500 ml-2">({(h.holiday_type ?? h.holidayType).replace('_', ' ')} · {h.pay_multiplier ?? h.payMultiplier}x)</span>
                    </div>
                    <button
                      onClick={() => apiFetch(`/api/holidays/${h.id}`, { method: 'DELETE' }).then(onRefreshOrg)}
                      className="text-red-600 hover:text-red-800 p-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <form onSubmit={handleCreateHoliday} className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:flex-wrap gap-2 text-xs">
                <input required type="date" value={hDate} onChange={(e) => setHDate(e.target.value)} className="w-full sm:w-auto min-w-0 px-3 py-2 rounded-lg border border-slate-300 font-mono" />
                <input required placeholder="Holiday Name" value={hName} onChange={(e) => setHName(e.target.value)} className="w-full sm:flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-300" />
                <select value={hType} onChange={(e) => setHType(e.target.value as any)} className="w-full sm:w-auto min-w-0 px-3 py-2 rounded-lg border border-slate-300">
                  <option value="regular">Regular (2.0x)</option>
                  <option value="special_non_working">Special Non-Working (1.3x)</option>
                </select>
                <button type="submit" className="w-full sm:w-auto px-4 py-2 rounded-lg bg-[#064E3B] text-white font-semibold cursor-pointer">
                  Add Holiday
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* POLICIES (SYSTEM ADMIN ONLY) */}
      {section === 'policies' && polState && (
        <form onSubmit={handleSavePolicies} className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
          <div>
            <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-700" />
              Configurable Attendance &amp; Payroll Policies
            </h2>
            <p className="text-sm text-slate-500">
              All grace periods, rounding rules, liveness thresholds, and multipliers are stored in the database and never hardcoded.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Organization Name</label>
              <input
                value={polState.company_name || ''}
                onChange={(e) => setPolState({ ...polState, company_name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Default Grace Period (min)</label>
              <input
                type="number"
                value={polState.default_grace_minutes ?? 15}
                onChange={(e) => setPolState({ ...polState, default_grace_minutes: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Time Rounding Step (min, 0=exact)</label>
              <input
                type="number"
                value={polState.rounding_rule_minutes ?? 0}
                onChange={(e) => setPolState({ ...polState, rounding_rule_minutes: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Min Liveness Motion Score</label>
              <input
                type="number"
                step="0.1"
                value={polState.min_liveness_motion_score ?? 1.5}
                onChange={(e) => setPolState({ ...polState, min_liveness_motion_score: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Night Diff Premium (%)</label>
              <input
                type="number"
                value={polState.night_diff_rate_percent ?? 10}
                onChange={(e) => setPolState({ ...polState, night_diff_rate_percent: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Overtime Rate (%)</label>
              <input
                type="number"
                value={polState.overtime_rate_percent ?? 125}
                onChange={(e) => setPolState({ ...polState, overtime_rate_percent: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Face ID Match Threshold (0.35–0.75, lower is stricter)</label>
              <input
                type="number"
                step="0.01"
                min={0.35}
                max={0.75}
                value={polState.face_match_threshold ?? 0.55}
                onChange={(e) => setPolState({ ...polState, face_match_threshold: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-6 pt-2 text-sm text-slate-700">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(polState.geofence_strict_mode)}
                onChange={(e) => setPolState({ ...polState, geofence_strict_mode: e.target.checked })}
              />
              Strict Geofence Enforcement (reject remote punches unless exception granted)
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(polState.require_selfie_pose)}
                onChange={(e) => setPolState({ ...polState, require_selfie_pose: e.target.checked })}
              />
              Require Random Pose Selfie Verification
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={polState.require_face_match !== 0 && polState.require_face_match !== false}
                onChange={(e) => setPolState({ ...polState, require_face_match: e.target.checked })}
              />
              Verify Selfie Against Registered Face ID (flag mismatches for HR)
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(polState.require_registered_device)}
                onChange={(e) => setPolState({ ...polState, require_registered_device: e.target.checked })}
              />
              Flag Unregistered Devices for Review
            </label>
          </div>

          <button type="submit" className="px-5 py-2.5 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-sm font-semibold cursor-pointer">
            Save Policy Settings
          </button>
        </form>
      )}

      {/* AUDIT LOGS */}
      {section === 'audit' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="p-5 border-b border-slate-200">
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <History className="w-5 h-5 text-emerald-700" /> Immutable Audit Logs
            </h2>
            <p className="text-xs text-slate-500">Every user creation, role change, approval, rejection, correction, policy update, and backup restore is logged.</p>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {auditLogs.map((a: any) => (
              <div key={a.id} className="p-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 min-w-0">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="font-semibold text-slate-900 break-words">
                    {a.action} · <span className="text-slate-600">{a.entity_type} ({a.entity_id})</span>
                  </div>
                  <div className="text-slate-500 break-words">Actor: {a.actor_name}</div>
                  {a.after_state && (
                    <pre className="text-[11px] font-mono bg-slate-50 p-2 rounded border border-slate-200 text-slate-700 overflow-x-auto w-full max-w-full whitespace-pre-wrap break-all">
                      {a.after_state}
                    </pre>
                  )}
                </div>
                <span className="font-mono text-slate-500 shrink-0">{new Date(a.created_at).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* BACKUPS & RECOVERY (SYSTEM ADMIN ONLY) */}
      {section === 'backups' && (
        <div className="space-y-5 min-w-0 w-full">
          <div className="flex flex-wrap items-center justify-between gap-4 min-w-0">
            <div className="min-w-0">
              <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
                <Database className="w-5 h-5 text-emerald-700 shrink-0" /> Backup &amp; Recovery
              </h2>
              <p className="text-sm text-slate-500">
                Automatic scheduled server snapshots every 30 minutes, SHA-256 integrity validation, export, and restore.
              </p>
            </div>
            <button
              onClick={handleCreateBackup}
              className="px-4 py-2 rounded-lg bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer shrink-0"
            >
              Run Manual Backup Now
            </button>
          </div>

          {storageStatus && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                  <Database className="w-4 h-4 text-emerald-700 shrink-0" />
                  Database Storage Mode:{' '}
                  <span className="text-emerald-700">
                    {storageStatus.storageMode === 'local'
                      ? 'Local SQLite Only'
                      : storageStatus.configured && storageStatus.tableReady
                        ? 'Cloud (Supabase) + Local SQLite'
                        : 'Local SQLite (Cloud not configured)'}
                  </span>
                </div>
                <p className="text-xs text-slate-600">{storageStatus.message}</p>
                <div className="text-[11px] text-slate-500 font-mono">
                  Local DB: Active ({storageStatus.companiesInLocal} company) · Cloud DB:{' '}
                  {storageStatus.tableReady
                    ? `Connected (${storageStatus.remoteRows} rows, ${storageStatus.companiesInCloud} company)`
                    : 'Off / Stand-by'}
                </div>
              </div>
              {storageStatus.storageMode !== 'local' && storageStatus.configured && (
                <button
                  type="button"
                  disabled={syncingStorage}
                  onClick={handleSyncNow}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-60"
                >
                  {syncingStorage ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                  {syncingStorage ? 'Syncing…' : 'Sync Cloud Now'}
                </button>
              )}
            </div>
          )}

          <div className="bg-white rounded-2xl border border-slate-200 w-full min-w-0 overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-3 px-4 font-semibold">Archive Filename</th>
                  <th className="py-3 px-4 font-semibold">Type</th>
                  <th className="py-3 px-4 font-semibold text-right">Records</th>
                  <th className="py-3 px-4 font-semibold text-right">Size</th>
                  <th className="py-3 px-4 font-semibold">Checksum</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {backups.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-mono font-semibold text-slate-900">{b.filename}</div>
                      <div className="text-slate-500">
                        {b.createdBy} · {new Date(b.createdAt).toLocaleString()}
                      </div>
                    </td>
                    <td className="py-3 px-4 capitalize text-slate-700">{b.backupType}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{b.recordCount}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {(b.sizeBytes / 1024).toFixed(1)} KB
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-500">
                      {b.checksum.slice(0, 12)}… ·{' '}
                      <span className={b.status === 'valid' ? 'text-emerald-700 font-semibold' : 'text-red-600 font-semibold'}>
                        {b.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        onClick={() => handleValidateBackup(b.id)}
                        className="px-2.5 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Validate
                      </button>
                      <button
                        onClick={() => handleRestoreBackup(b.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore
                      </button>
                      <button
                        onClick={() => handleDownloadBackup(b)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        Export
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <FaceEnrollmentModal
        open={Boolean(faceTargetEmp)}
        onClose={() => setFaceTargetEmp(null)}
        targetEmployeeId={faceTargetEmp?.id}
        targetEmployeeName={
          faceTargetEmp ? `${faceTargetEmp.first_name} ${faceTargetEmp.last_name}`.trim() : undefined
        }
        isReEnroll={Boolean(faceTargetEmp?.face_enrolled)}
        defaultFacingMode="environment"
        onEnrolled={() => {
          setStatusMsg(
            `Face ID saved for ${faceTargetEmp?.first_name || 'employee'} ${faceTargetEmp?.last_name || ''}.`
          );
          setFaceTargetEmp(null);
          loadEmployees();
        }}
      />

      <FaceEnrollmentModal
        open={Boolean(localFaceModalFor)}
        onClose={() => setLocalFaceModalFor(null)}
        targetEmployeeName={
          localFaceModalFor === 'user'
            ? uFullName.trim() || 'New User'
            : `${firstName} ${lastName}`.trim() || 'New Employee'
        }
        defaultFacingMode="environment"
        onLocalCapture={(result) => {
          if (localFaceModalFor === 'user') {
            setUFaceData(result);
            setStatusMsg('Face ID captured. Click "Create User Account" to save it.');
          } else {
            setEmpFaceData(result);
            setStatusMsg('Face ID captured. Click "Save Employee" to save it.');
          }
          setLocalFaceModalFor(null);
        }}
      />

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-confirm-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-600" />
              </div>
              <div className="min-w-0">
                <h3 id="delete-confirm-title" className="text-base font-bold text-slate-900">
                  Delete {deleteTarget.type === 'user' ? 'User Account' : 'Employee'}?
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 break-words">
                  <span className="font-semibold text-slate-800">{deleteTarget.name}</span> · {deleteTarget.subtitle}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-red-50/70 border border-red-200/80 p-3 text-xs text-red-900 leading-relaxed">
              This will permanently remove this {deleteTarget.type === 'user' ? 'user account' : 'employee profile'}
              {deleteTarget.type === 'user' && deleteTarget.hasEmployee ? ', linked employee profile,' : ''}
              {deleteTarget.type === 'employee' ? ', linked login account,' : ''} and all related records
              (attendance logs, selfies, flags, leave/overtime/correction requests, notifications, and registered devices)
              so no broken database links remain. This action cannot be undone.
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                {deleting ? 'Deleting…' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
