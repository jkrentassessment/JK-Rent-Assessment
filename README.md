# J&K Rent Assessment

An offline Android app for valuing structures and assessing rent under the **R&B Rent Schedule 2018** (CE PWD (R&B) Kashmir Order No. 328 of 2018-19, effective 01-10-2018). It produces a **linked Excel workbook** with live formulas.

## Inputs
- Applicant / owner, S/o, D/o or W/o, location, occupant department, structure number, division, sub-division, AEE and JE
- For each structure: number of storeys (1–5), plinth area, age, economic life, condition, and attic floor with its area
- Specifications: category A, B, C, D or Nil for each of the 10 components (Annexure B descriptions are filled in automatically and can be edited)
- Services: sanitary points, additional sanitary points, extra water points, and lighting, heating and fan points
- Miscellaneous items: almirahs and wardrobes, marble, marble chips, Kota, vitrified and ceramic tiles, MS grills, or any custom item at market rate. Quantities can be typed as measurements, e.g. `16'-0" x 2'-0"` or `2*(14+12)*8`.
- Escalation factor (applied to schedule-rate items only; custom market-rate items are not escalated), total carpet area and carpet area under occupation

## Outputs
- Net plinth area rate, value of each structure, and the total value of the structures
- Rent per annum at 6.5% and rent per month (only when "Valuation and rent assessment" is chosen)
- An Excel file containing:
  - **One sheet per structure** with the component-wise calculation. Sheet 1 also holds the case details: applicant, location, coordinates, purpose, date and escalation factor.
  - The **total of all structures** and, when rent assessment is chosen, the **rent per annum and per month**, both at the end of the last structure sheet
  - **Particulars** (Annexure E), only for rent assessment
  - A hidden **Schedule 2018** sheet with the rates the formulas use

  All sheets are linked by formulas. Yellow cells are inputs.

## Build the APK on GitHub
1. Create a new repository, e.g. `JK-Rent-Assessment`.
2. **Add file → Upload files**, upload `index.html`, `package.json`, `capacitor.config.json`, `prepare.js` and `README.md`, then **Commit changes**.
3. **Add file → Create new file**. Name it `.github/workflows/build-apk.yml`, paste in the contents of that file, then **Commit changes**.
4. Open the **Actions** tab and wait for the green tick (about 6 minutes). Under **Artifacts**, download **JK-Rent-Assessment-APK**, unzip it, and install `JK-Rent-Assessment.apk` on the phone.

Your data stays on the phone, so use **Settings → Export backup** regularly.

## iPhone web app
The iPhone version is the same app served from `docs/app/` on GitHub Pages: https://jkrentassessment.github.io/JK-Rent-Assessment/app/
Whenever `index.html` changes, copy it to `docs/app/index.html` and bump `CACHE` in `docs/app/sw.js` so phones pick up the update.

## Usage counter
The website and the app send anonymous counts to the Cloudflare Worker (`POST /hit`).
Cloudflare setup: create a D1 database, bind it to the Worker as `DB`, add a secret `STATS_KEY`.
Management dashboard: `https://jk-rent-pay.ubaidmushtaqmir.workers.dev/admin` (sign in with STATS_KEY). Source of the page: worker/admin.html (embedded in worker.js as ADMIN_HTML).

## Android in-app updates
Installed Android apps (from v2026120101 on) update themselves from `docs/android/`.
On every release: bump `APP_BUILD` in index.html, copy index.html to `docs/android/index.html`,
and set the same number in `docs/android/version.json` (optional `note` is shown to users).
The Play Store build (free) never self-updates. Apps older than this send no version on payment;
the Worker asks them to download the new APK once (set `REQUIRE_UPDATE=off` on the Worker to disable).

## Processing fee
90 paisa per ₹1 lakh of the report's final value (minimum ₹1), worked out in `index.html` (`FEE`, `feePaise`) and charged through the Worker `/order` (amount sent in paise).
One payment unlocks Excel + PDF for a case; if the value later rises, only the balance is charged. Cases paid under the old flat ₹10 stay unlocked.
Wording used everywhere: "A minimal, usage-based fee to keep the app running, hosted, updated and published for you. No subscriptions. Pay only for what you use."
