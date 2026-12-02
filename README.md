<div align="center">
  <img src="assets/icon.png" alt="Splitwiser App Icon" width="112" height="112" />

  <h1>Splitwiser</h1>

  <p><strong>Track expenses. Split bills. Stay in control.</strong></p>
  <p>A clean, offline-first Android &amp; mobile app for tracking personal spending and sharing expenses with friends, family, roommates, couples, and travel groups.</p>

  <p>
    <a href="https://play.google.com/store/apps/details?id=com.prashiln79.splitwiser">
      <img src="https://img.shields.io/badge/Google_Play-Get_Splitwiser-078B61?style=for-the-badge&logo=google-play&logoColor=white" alt="Get Splitwiser on Google Play" />
    </a>
    <a href="https://prashiln79.github.io/splitwiser/">
      <img src="https://img.shields.io/badge/Website-Product_Page-18221D?style=for-the-badge&logo=githubpages&logoColor=white" alt="Splitwiser Product Website" />
    </a>
    <a href="https://prashiln79.github.io/splitwiser/privacy-policy.html">
      <img src="https://img.shields.io/badge/Privacy-Zero_Ads_%26_No_Data_Sale-059669?style=for-the-badge" alt="Privacy Policy" />
    </a>
  </p>

  <br />

  <img src="assets/store/feature-graphic-1024x500.jpg" alt="Splitwiser Feature Graphic — Track personal expenses and split group bills" width="840" />
</div>

---

## About Splitwiser

**Splitwiser** brings everyday **personal expense tracking** and **shared group bill splitting** together in one calm, transparent workspace.

Whether you want to understand where your own money goes each month, split flat rent and utilities with roommates, track holiday spending on a group trip, or settle day-to-day tabs with friends, Splitwiser keeps every balance accurate—without spreadsheets, ads, or manual math.

- **Personal Expense Tracker:** Dedicated personal ledger with automatic on-device category suggestions, budgets, and monthly charts.
- **Shared Groups & Friends:** Purpose-built group types (`Trip`, `Home`, `Couple`, `Family`, `Friends`, `Work / Team`, `Personal`, `Other`) plus direct 1-on-1 friend balances.
- **Offline-First Reliability:** Works even without internet via local SQLite storage and syncs automatically to Firebase Firestore when you reconnect.

---

## Screenshots & Brand Assets

The visuals below come directly from the verified assets in this repository (`assets/store/` and `assets/`).

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/friends-illustration.png" alt="Splitwiser Friends &amp; Group Sharing Illustration" width="260" />
      <br />
      <strong>Groups &amp; Friend Splitting</strong>
      <br />
      <sub>Invite members via 6-character code or QR code and split bills equitably.</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/settled-illustration.png" alt="Splitwiser Settled Group Balances Illustration" width="260" />
      <br />
      <strong>Clear Balances &amp; All-Settled Tracking</strong>
      <br />
      <sub>See who owes whom at a glance and simplify group repayments.</sub>
    </td>
  </tr>
</table>

### Mobile Screen Captures Checklist

Dedicated device screenshots have not yet been committed to [`assets/store/raw/`](assets/store/raw/). Once captured from a release build, place PNG screenshots at the paths below to populate the GitHub README and website gallery without changing code:

| # | Screen | Expected Asset Path |
| --- | --- | --- |
| 1 | Home dashboard | `docs/screenshots/01-home-dashboard.png` |
| 2 | Personal expenses ledger | `docs/screenshots/02-personal-expenses.png` |
| 3 | Group list & summary cards | `docs/screenshots/03-group-list.png` |
| 4 | Add expense screen | `docs/screenshots/04-add-expense.png` |
| 5 | Expense splitting methods | `docs/screenshots/05-expense-splitting.png` |
| 6 | Group balances & charts | `docs/screenshots/06-group-balances.png` |
| 7 | Settle up / settlement history | `docs/screenshots/07-settlements.png` |
| 8 | Monthly statistics dashboard | `docs/screenshots/08-statistics.png` |

---

## Key Features

### Personal Expense Management
- Record everyday personal purchases in a dedicated **Personal** tracker group.
- Automatic on-device category & subcategory prediction across descriptions and notes—improving locally from your own manual corrections without external AI APIs.
- Attach optional notes and local receipt photos directly from your device.
- Get instant description suggestions based on your previous entries and duplicate-expense warnings.

### Shared Expenses & Flexible Bill Splitting
- Create shared groups (`Home`, `Trip`, `Couple`, `Family`, `Friends`, `Work / Team`, `Other`) with tailored default category templates and optional custom categories.
- Track direct **1-on-1 friend balances** outside of groups.
- Split costs with six verified calculation modes using integer minor-unit precision:
  - **Equal split** (all or selected members)
  - **Exact / Unequal amounts**
  - **Percentage splits**
  - **Weighted shares**
  - **Adjustments**
  - **Itemized splits** (per-item assignment with proportional tax & tip distribution)
- Support single payers or multiple co-payers on any bill, and edit or delete expenses cleanly anytime.

### Balances, Budgets & Settlements
- View instant `"You are owed"` and `"You owe"` summaries across Home, Groups, and Friends.
- Toggle **Simplify Debts** per group to reduce the total number of settlement transfers.
- Record completed repayments manually, review settlement history logs, and share balance reminders or payment summaries via system share sheet.
- Set overall and category-level **Group Budgets** (`monthly`, `weekly`, or custom `trip` dates) with 75%, 90%, and 100% alert thresholds.

### Financial Insights & Statistics
- Monthly spending overview switchable across **All**, **Shared Groups**, and **Personal** scopes.
- Interactive **Daily**, **Weekly**, and **6-Month** trend charts with transaction drill-downs.
- **Category Donut Chart** and expandable **Subcategory Breakdowns** inside both Group Details and Global Statistics.

### Multi-Currency, Offline & Customization
- Record expenses in multiple currencies (including 2- and 3-decimal currencies such as `INR`, `USD`, `EUR`, `GBP`, and `KWD`) with strict per-currency isolation and manual conversion logging.
- Full offline creation, editing, and balance viewing powered by local SQLite caching with automatic queue-based Cloud Firestore sync on reconnect.
- Search group expenses, export ledgers in **CSV** or formatted text summary, protect access with **PIN Passcode & Biometric Lock**, switch **Light / Dark / System** appearance, and choose from **8 supported languages** (`English`, `Spanish`, `French`, `Portuguese (BR)`, `Simplified Chinese`, `Arabic`, `Indonesian`, `Russian`).

---

## How It Works

1. **Install Splitwiser** from [Google Play](https://play.google.com/store/apps/details?id=com.prashiln79.splitwiser).
2. **Start immediately** as a guest user or sign in with Google to enable cloud sync across devices.
3. **Add a personal tracker or create a group** using a template (`Trip`, `Home`, `Couple`, `Family`, `Friends`, `Work`, etc.) and invite members via a 6-character join code or QR code.
4. **Record shared or personal expenses** with smart on-device category suggestions, currency selection, notes, or local receipt images.
5. **Split bills equitably** using Equal, Exact, Percentage, Shares, Adjustments, or Itemized splits—even with multiple payers.
6. **Review real-time balances & insights** via net totals, simplified debts, budgets, and interactive monthly/category charts.
7. **Record settlements** manually whenever members pay each other back so balances update to zero cleanly.

---

## Technology Stack

| Layer | Technologies Used (`package.json`) |
| --- | --- |
| **Mobile Framework** | Expo (`^58.0.0`), React Native (`0.88.1`), React (`19.3.0`), TypeScript (`~6.0.3`) |
| **Navigation** | `@react-navigation/native` (`^7.1.16`), `@react-navigation/native-stack` (`^7.3.23`), `@react-navigation/bottom-tabs` (`^7.4.4`) |
| **Backend & Cloud Sync** | Firebase SDK (`^12.19.0` — Cloud Firestore & Firebase Auth), `@react-native-google-signin/google-signin` (`^13.3.1`) |
| **Offline Storage & Queue** | `expo-sqlite` (`~58.0.15`), `@react-native-async-storage/async-storage` (`2.2.0`), `expo-secure-store` (`~58.0.2`), `@react-native-community/netinfo` (`12.0.1`) |
| **UI & Visualizations** | `lucide-react-native` (`^1.67.0`), `react-native-svg` (`15.16.0`), `react-native-paper` (`^5.14.5`), `react-native-qrcode-svg` (`^6.3.54`) |
| **Device & Localization** | `i18next` (`^27.0.1`), `react-i18next` (`^18.0.1`), `expo-localization`, `expo-local-authentication`, `expo-notifications`, `expo-image-picker` |

---

## Installation & Development

### Prerequisites
- Node.js (LTS recommended) and `npm`
- Expo CLI (`npx expo`)
- Android Studio / Android SDK (for local Android builds) or Xcode (for iOS builds)
- A Firebase project configured for Authentication and Cloud Firestore

### Setup Steps

1. **Clone the repository and install dependencies:**
   ```bash
   git clone https://github.com/prashiln79/splitwiser.git
   cd splitwiser
   npm install
   ```

2. **Configure Firebase locally:**
   Copy the example configuration and fill in your own Firebase Web SDK keys (never commit private credentials):
   ```bash
   cp src/config/firebase.ts.example src/config/firebase.ts
   ```
   For native Android Google Sign-In / Firebase integration, place your own `google-services.json` in the repository root as configured in `app.json`.

3. **Run development servers:**
   ```bash
   npm start          # Start Expo dev server
   npm run android    # Launch on Android emulator/device
   npm run ios        # Launch on iOS simulator/device
   npm run web        # Launch web preview
   ```

4. **Type checking and test suite:**
   ```bash
   npm run ts:check   # Run TypeScript compiler checks (tsc --noEmit)
   npm test           # Run all 25 automated TypeScript unit & financial test suites
   ```

5. **Android release builds (via EAS local build scripts):**
   ```bash
   npm run build:apk  # Build local Android preview APK
   npm run build:aab  # Build local Android production AAB
   ```

---

## Repository Structure

```text
splitwiser/
├── assets/                 # App icons, store banner graphics & illustrations
├── docs/                   # GitHub Pages website, redirect route, privacy policy & QA docs
├── plugins/                # Expo config plugins (hardware features)
├── src/
│   ├── components/         # Reusable charts, cards, split modals & category sheets
│   ├── config/             # Firebase configuration & example template
│   ├── context/            # Auth, Theme, Security & Notification contexts
│   ├── db/                 # Local SQLite database initialization & migrations
│   ├── i18n/               # 8-language translation resources
│   ├── navigation/         # Stack & bottom-tab navigators
│   ├── repositories/       # Local-first SQLite repositories
│   ├── screens/            # Home, Groups, Add Expense, Balances, Budgets, Stats, Settings
│   ├── services/           # Firestore sync, category prediction, budgets, exports, alerts
│   ├── sync/               # Durable offline sync queue & connectivity monitor
│   ├── theme/              # Light/dark color palettes & typography system
│   ├── types/              # Core TypeScript domain interfaces
│   └── utils/              # Minor-unit financial math, balance calculator, search & formatting
└── tests/                  # Automated financial, balance, category, offline & i18n test suites
```

---

## Links

- **Google Play Store:** [Get Splitwiser on Google Play](https://play.google.com/store/apps/details?id=com.prashiln79.splitwiser)
- **Product Landing Page:** [prashiln79.github.io/splitwiser](https://prashiln79.github.io/splitwiser/)
- **Direct Download Redirect:** [prashiln79.github.io/splitwiser/download/](https://prashiln79.github.io/splitwiser/download/)
- **Privacy Policy:** [Privacy Policy](https://prashiln79.github.io/splitwiser/privacy-policy.html)
- **Account & Data Deletion:** [Data Deletion Request](https://prashiln79.github.io/splitwiser/delete-account.html)
- **Issue Tracker:** [GitHub Issues](https://github.com/prashiln79/splitwiser/issues)

---

## License

This repository includes an existing MIT License file in [LICENSE](LICENSE). Review the repository license and [privacy policy](https://prashiln79.github.io/splitwiser/privacy-policy.html) before redistributing code or branding assets.
