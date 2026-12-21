# CAPT.DTR — User Manual (Non-Technical Guide)

Welcome to **CAPT.DTR**, a modern web and mobile attendance and Daily Time Record (DTR) system. This guide explains how to use every feature in plain language, organized by role.

---

## 1. Getting Started

### Opening and Sharing the App
- Open the app link in any phone, tablet, or computer browser:
  `https://ais-pre-c654qzcc7oi3b6zildzzhs-156754432074.asia-east1.run.app/`
- On the start page, tap **Share** to display a scannable **QR code** of the app link. You can also **Copy Link** or **Download QR** to print and post at your office lobby.

### Installing the App on Your Phone, Tablet, or Computer (PWA)
CAPT.DTR can be installed like a normal app and opens full-screen without browser bars:
- **Android (Chrome):** Tap **Install App** in the top menu (or browser menu → **Install app** / **Add to Home screen**).
- **iPhone / iPad (Safari):** Tap the **Share** icon → **Add to Home Screen** → **Add**.
- **Desktop (Chrome / Edge):** Click **Install App** in the top bar (or the install icon in the address bar).

![Scan to open CAPT.DTR and install it as an app on Android, iPhone/iPad, or Desktop](images/05-share-app-qr.png)

### Signing In
1. Enter your **Company Code** (provided by your System Admin or HR).
2. Enter your **Work Email** and **Password**.
3. Tap **Connect & Sign In**.

> **Security Note:** Once a company workspace is registered, the public **Create New Company** option is automatically hidden and locked so outsiders cannot create unauthorized companies. Only your System Admin or HR can add new user accounts.

### Forgot Password
1. On the sign-in screen, click **Forgot password?**.
2. Enter your **Company Code** and **Work Email**, then tap **Request Recovery Token**.
3. Enter the **6-digit recovery code** and your new password (at least 8 characters), then tap **Reset Password**.

---

## 2. Employee Guide (Mobile App)

### Registering Your Phone (One-Time Per Device)
The first time you sign in from a new phone or browser, CAPT.DTR prompts you to **Register This Device**:
1. Tap **Register This Device** on the home screen.
2. Wait for your **System Admin, HR, or Branch Manager** to approve it in the Review Inbox.
3. Each physical device (e.g., PC vs. mobile phone) is registered separately for security. Once approved, that device stays approved unless revoked.

### Clocking In & Out (Daily 4-Punch Flow)
Each regular workday supports four punches in order (duplicate punches for the same date and slot are automatically blocked):
1. **AM Time In** — Morning arrival
2. **AM Time Out (Lunch)** — Leaving for lunch break
3. **PM Time In** — Returning from lunch break
4. **PM Time Out** — End of shift

To record a punch:
1. Tap the active punch button (e.g., **AM Time In (Scan Kiosk QR)**).
2. Allow **Camera** and **Location (GPS)** permissions when prompted.
3. Scan the rotating QR code shown on the office Lobby Kiosk.
4. Follow the on-screen **selfie pose prompt** (e.g., look straight / turn slightly).
5. Confirm your punch. If the punch is outside the office geofence or liveness check is low, it is saved and marked for HR review rather than silently lost.

![Daily 4-punch attendance flow: AM Time In, AM Time Out, PM Time In, and PM Time Out with QR, GPS, and selfie pose verification](images/01-daily-attendance-flow.png)

### Viewing Your Personal DTR
- Tap **My DTR** in the bottom navigation bar.
- Check your daily AM/PM arrivals, departures, total regular hours, undertime, overtime, and missing logs.
- **Red time entries** indicate late AM or PM arrivals based on your assigned schedule (and grace period).
- Corrected punches show the original time struck through alongside the approved updated time.

### Filing Requests
Tap **Requests** to submit:
- **Leave Request** (vacation, sick, emergency, maternity/paternity, or unpaid; whole day or half day)
- **Overtime Request** (date, minutes requested, and reason)
- **Correction Request** (missing or erroneous time in/out with requested timestamp and reason)

You can track approval status and cancel pending requests right from the list.

---

## 3. Lobby Kiosk Guide (Shared Tablet / Laptop)

1. Tap **Launch Lobby Kiosk** from the start page or admin top bar.
2. Enter the **Company Code** if prompted and select the active kiosk station (e.g., Main Lobby).
3. The kiosk displays:
   - Live server clock
   - **Rotating QR code** (automatically refreshes every 20 seconds for anti-replay security)
   - **Recent punches feed** (updated in real time)
4. **Offline PIN Backup:** If the office internet drops or an employee does not have their phone, tap **PIN Backup**, enter the numeric **Employee ID** (e.g., `0001`), 4–6 digit **PIN**, select the punch type, and take a quick selfie. Offline punches queue locally on the kiosk and sync automatically when internet returns.

---

## 4. Manager Guide (Branch-Scoped)

Managers have access to their **assigned branch only**:
- **Live Board:** Monitor present, late, not-yet-in, absent, and on-leave staff; watch live punches; and view the **Headquarter & Geofence Map** for their branch.
- **Review Inbox:**
  - **Flagged Punches:** Compare the neutral and pose selfie captures side by side, inspect GPS distance from the branch, and **Verify** or **Reject** with notes.
  - **Requests:** Approve, reject, or ask for more info on leave, overtime, and attendance corrections.
  - **Device Approvals:** Approve or revoke employee phones/browsers.
- **DTR & Timesheet:** View, filter, print (Civil Service Form No. 48 layout), and export branch DTR summaries.

![Role-based access matrix for Employee, Branch Manager, HR Admin, and System Admin](images/03-roles-overview.png)

---

## 5. HR Staff & System Admin Guide

### Live Board & HQ Geofence Map
- Shows live attendance KPIs (Present, Late, Not Yet In, Absent, On Leave, Needs Review), branch selector, shift progress bar, and real-time punch feed.
- Scroll down to the **Headquarter & Geofence Map** to see every branch pin, exact latitude/longitude coordinates, and the shaded circular geofence range.
- Toggle **Map / Satellite**, click any pin to view and copy its GPS coordinates, click **Fit all** to zoom out to all branches, or click **Manage locations** to edit geofences directly.

### Users & Roles / Staff Management
- Go to **Users & Roles** (or **Organization → Employees**).
- Create accounts for **System Admin**, **HR**, **Manager**, and **Employee** roles.
- **Numeric Employee IDs & PINs:** Employee IDs accept digits only (leading zeros like `0001` are preserved automatically). Kiosk PINs accept 4–6 digits only.
- Click **Edit** on any user or employee to update name, email, role, branch, department, position, work schedule, Employee ID, Kiosk PIN, field-exception permission, employment status, or reset their password.

### Editing Work Schedules & Late-Time Rules
1. Open **Organization → Schedules**.
2. Edit existing schedules (e.g., **Normal Schedule 8:00 AM–5:00 PM Mon–Fri** or **Compressed Schedule 7:00 AM–6:00 PM Mon–Thu**) or create a new schedule.
3. Configure:
   - **AM Time In / AM Time Out (Lunch)**
   - **PM Time In / PM Time Out**
   - **Working Days** (check Mon–Sun)
   - **Compressed / Friday Follows Normal** option (automatically applies Normal Schedule on Fridays)
   - **Grace Period (minutes):** Defaults to `15` minutes. **Set to `0` if you want any arrival after 8:00 AM (e.g., 8:01 AM) or 1:00 PM (e.g., 1:01 PM) immediately flagged late in red.**
   - **Rounding rule (minutes)**
4. Assign employees to a schedule from **Organization → Employees** (or **Users & Roles**). All attendance monitoring and DTR calculations update automatically.

![Normal vs. Compressed work schedules, Friday Normal fallback, and grace period / late time-in highlighting rules](images/02-schedule-late-rules.png)

### Editing Branch GPS & Geofence Range
1. Open **Organization → Branches & Geofences**.
2. Click **Edit GPS / Radius** on any branch.
3. Use one of three easy methods to set exact coordinates:
   - Click directly on the **interactive map** to drop the pin on your office building (switch to **Satellite** view for pinpoint accuracy).
   - Click **Use My Current GPS** when standing at the office.
   - Type **Latitude**, **Longitude**, and **Radius (meters)** manually — the amber preview pin and circle resize live on the map.
4. Click **Save Location**.
5. To add a new branch, click **Pick on Map** in the Add New Branch form to preview and place the new pin before saving.

![Headquarter & Geofence Map guide showing HQ coordinates, shaded radius circle, and on-time vs. review zones](images/04-geofence-map-guide.png)

### Policies, Holidays, Audit Logs & Backups (System Admin)
- **Holidays:** Add regular or special non-working holidays in **Organization → Holidays**.
- **Policies:** Configure default grace period, rounding, selfie pose requirement, registered-device requirement, strict geofence mode, minimum liveness score, overtime/night differential/holiday multipliers, and backup interval.
- **Audit Logs:** Review a timestamped record of sensitive changes (registrations, edits, approvals, reviews, policy updates).
- **Backups:** Create manual snapshots, validate integrity checksums, download JSON backups, or restore a previous snapshot.

### Exporting & Printing DTR Reports
1. Go to **DTR & Timesheet**.
2. Select the payroll period or custom date range, branch, department, or search by employee.
3. Click any employee row to inspect day-by-day entries (late AM/PM entries highlighted in **red**, undertime, overtime, missing logs, and holiday/leave tags).
4. Export to **Excel / CSV**, **PDF**, or print using the **Civil Service Form No. 48** layout.

---

## 6. Common Questions & Troubleshooting

- **Why am I asked to register my device again when switching from PC to phone?**
  Each device and browser has its own fingerprint for security. Approve both your PC and phone once in **Review Inbox → Device Approvals**.
- **Why does an 8:05 AM punch not show as late?**
  Check **Grace Period (minutes)** in **Organization → Schedules** and **Policies**. Change it from `15` to `0` to treat 8:01 AM / 1:01 PM and later as immediately late.
- **Why is my employee seeing "Outside geofence"?**
  Open **Organization → Branches & Geofences**, inspect the branch circle on the Satellite map, and either re-center the pin on the actual building or increase the radius (e.g., 100–250 m to account for indoor GPS drift).
- **Why can't someone click "Create New Company" anymore?**
  Once your organization is registered, public company creation is automatically disabled to prevent unauthorized workspaces. Add new staff inside your existing workspace under **Users & Roles**.
- **GPS or Camera is blocked on mobile?**
  Ensure you opened the app via `https://` and allowed **Camera** and **Location** permissions in your browser site settings.
