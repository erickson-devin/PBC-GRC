# Operating system lifecycle table: verification checklist

**Status: verified, 39 of 40 rows.** Devin Erickson checked the rows against Microsoft's pages on 2026-11-30 and confirmed 39. The remaining row, `win11-26h2-home-pro`, was one day off, has been corrected and stays a draft until it is ticked. Until a person has checked rows against the vendors' own pages and ticked them below, the app counts user devices by operating system but shows no end-of-life status and stages no POA&M drafts.

The table is `src/data/lifecycle/osLifecycleTable.ts`. It lists the operating system products and, once rows are transcribed, the vendor end-of-life date of each release. A date is shown in the app only after a person has checked it. This file is the record of that check. A test compares it with the table, so a row cannot change in one without the other.

## How to verify a row

1. Transcribe the row from the lifecycle page the vendor publishes, never from memory. Record the page address, the date it was retrieved and the SHA-256 of the page as fetched in the row's `source`. Put the row into the table with `draft(...)`, which keeps it out of use, and add its row below with an empty box, copying the id, the dates and the address exactly.
2. Open the address in the "URL" column and confirm the page is the vendor's own lifecycle page. Compare the release, the edition, the end-of-life date and the extended support date, character for character. Paid extended support is recorded in its own column and never makes a release count as supported.
3. Tick the row. For a vendor that publishes no end-of-life date, the dates stay `-` and the row stays `NO_VENDOR_DATE`.
4. Change `draft(...)` to `v(...)` for the rows you ticked. When every row you mean to use is ticked, set `meta.verified`, `meta.verifiedBy` and `meta.verifiedOn`, and run `npx tsx tests/osLifecycle.test.ts`.

## Checklist

| Row id | Product | Release | Edition | End of life | Extended support ends | Source | URL | Checked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| win10-22h2-home-pro | Windows 10 | 22H2 | Home and Pro | 2025-10-14 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-21h2-home-pro | Windows 10 | 21H2 | Home and Pro | 2023-06-13 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-21h1-home-pro | Windows 10 | 21H1 | Home and Pro | 2022-12-13 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-20h2-home-pro | Windows 10 | 20H2 | Home and Pro | 2022-05-10 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-2004-home-pro | Windows 10 | 2004 | Home and Pro | 2021-12-14 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-1909-home-pro | Windows 10 | 1909 | Home and Pro | 2021-05-11 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-1903-home-pro | Windows 10 | 1903 | Home and Pro | 2020-12-08 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-1809-home-pro | Windows 10 | 1809 | Home and Pro | 2020-11-10 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-1803-home-pro | Windows 10 | 1803 | Home and Pro | 2019-11-12 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-1709-home-pro | Windows 10 | 1709 | Home and Pro | 2019-04-09 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-1703-home-pro | Windows 10 | 1703 | Home and Pro | 2018-10-09 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-1607-home-pro | Windows 10 | 1607 | Home and Pro | 2018-04-10 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-1511-home-pro | Windows 10 | 1511 | Home and Pro | 2017-10-10 | - | Microsoft Lifecycle: Windows 10 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro | [x] |
| win10-22h2-ent-edu | Windows 10 | 22H2 | Enterprise and Education | 2025-10-14 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win10-21h2-ent-edu | Windows 10 | 21H2 | Enterprise and Education | 2024-06-11 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win10-21h1-ent-edu | Windows 10 | 21H1 | Enterprise and Education | 2022-12-13 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win10-20h2-ent-edu | Windows 10 | 20H2 | Enterprise and Education | 2023-05-09 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win10-2004-ent-edu | Windows 10 | 2004 | Enterprise and Education | 2021-12-14 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win10-1909-ent-edu | Windows 10 | 1909 | Enterprise and Education | 2022-05-10 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win10-1903-ent-edu | Windows 10 | 1903 | Enterprise and Education | 2020-12-08 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win10-1809-ent-edu | Windows 10 | 1809 | Enterprise and Education | 2021-05-11 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win10-1803-ent-edu | Windows 10 | 1803 | Enterprise and Education | 2021-05-11 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win10-1709-ent-edu | Windows 10 | 1709 | Enterprise and Education | 2020-10-13 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win10-1703-ent-edu | Windows 10 | 1703 | Enterprise and Education | 2019-10-08 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win10-1607-ent-edu | Windows 10 | 1607 | Enterprise and Education | 2019-04-09 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win10-1511-ent-edu | Windows 10 | 1511 | Enterprise and Education | 2017-10-10 | - | Microsoft Lifecycle: Windows 10 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-10-enterprise-and-education | [x] |
| win11-26h2-home-pro | Windows 11 | 26H2 | Home and Pro | 2028-10-10 | - | Microsoft Windows 11 release information | https://learn.microsoft.com/en-us/windows/release-health/windows11-release-information | [ ] |
| win11-26h1-home-pro | Windows 11 | 26H1 | Home and Pro | 2028-03-14 | - | Microsoft Lifecycle: Windows 11 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-home-and-pro | [x] |
| win11-25h2-home-pro | Windows 11 | 25H2 | Home and Pro | 2027-10-12 | - | Microsoft Lifecycle: Windows 11 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-home-and-pro | [x] |
| win11-24h2-home-pro | Windows 11 | 24H2 | Home and Pro | 2026-10-13 | - | Microsoft Lifecycle: Windows 11 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-home-and-pro | [x] |
| win11-23h2-home-pro | Windows 11 | 23H2 | Home and Pro | 2025-11-11 | - | Microsoft Lifecycle: Windows 11 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-home-and-pro | [x] |
| win11-22h2-home-pro | Windows 11 | 22H2 | Home and Pro | 2024-10-08 | - | Microsoft Lifecycle: Windows 11 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-home-and-pro | [x] |
| win11-21h2-home-pro | Windows 11 | 21H2 | Home and Pro | 2023-10-10 | - | Microsoft Lifecycle: Windows 11 Home and Pro | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-home-and-pro | [x] |
| win11-26h2-ent-edu | Windows 11 | 26H2 | Enterprise and Education | 2029-10-09 | - | Microsoft Lifecycle: Windows 11 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-enterprise-and-education | [x] |
| win11-26h1-ent-edu | Windows 11 | 26H1 | Enterprise and Education | 2029-03-13 | - | Microsoft Lifecycle: Windows 11 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-enterprise-and-education | [x] |
| win11-25h2-ent-edu | Windows 11 | 25H2 | Enterprise and Education | 2028-10-10 | - | Microsoft Lifecycle: Windows 11 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-enterprise-and-education | [x] |
| win11-24h2-ent-edu | Windows 11 | 24H2 | Enterprise and Education | 2027-10-12 | - | Microsoft Lifecycle: Windows 11 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-enterprise-and-education | [x] |
| win11-23h2-ent-edu | Windows 11 | 23H2 | Enterprise and Education | 2026-11-10 | - | Microsoft Lifecycle: Windows 11 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-enterprise-and-education | [x] |
| win11-22h2-ent-edu | Windows 11 | 22H2 | Enterprise and Education | 2025-10-14 | - | Microsoft Lifecycle: Windows 11 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-enterprise-and-education | [x] |
| win11-21h2-ent-edu | Windows 11 | 21H2 | Enterprise and Education | 2024-10-08 | - | Microsoft Lifecycle: Windows 11 Enterprise and Education | https://learn.microsoft.com/en-us/lifecycle/products/windows-11-enterprise-and-education | [x] |

## Where the draft rows came from

The rows above were produced on 2026-11-30 by a script from the pages below, as fetched that day. No date was typed in or recalled.

- `win10-home-pro.html`: SHA-256 `868a4340ea3c74f402f23f2536603c5f0613bf8ed0095f2b1e15aaefe0e61e16`
- `win10-ent-edu.html`: SHA-256 `a7e7915bf6f792465087c626a07491e077e3af060ed67911e86d7c52b48a9217`
- `win11-home-pro.html`: SHA-256 `2c26166d5964d269f0d51dc6e4ab0a29a2e6b74552c2617e2c6a61db2713b322`
- `win11-ent-edu.html`: SHA-256 `85d2c7d9a91995f5621ee6ff5af65b0acb8f0cb08af8b54333f54324ebe90ebb`

The lifecycle pages give each end date as a UTC timestamp that the page displays as a date in the America/Los_Angeles time zone. The end-of-life date in the table is that displayed date: the last day the release is supported. In a browser the page shows the same date; the raw value is in the page source.

The OS build of each release comes from the "Version ... (OS build ...)" headings of the Windows 10 and Windows 11 release information pages (`https://learn.microsoft.com/en-us/windows/release-health/release-information` and `https://learn.microsoft.com/en-us/windows/release-health/windows11-release-information`). It is how a scanner-reported version such as `10.0.22631` is matched to a release. Check it with the date.

### Page value and derived date, per row

- `win10-22h2-home-pro`: page value "10/15/2025 6:59:59 AM" (UTC) -> 2025-10-14 in America/Los_Angeles; OS build 19045
- `win10-21h2-home-pro`: page value "6/14/2023 6:59:59 AM" (UTC) -> 2023-06-13 in America/Los_Angeles; OS build 19044
- `win10-21h1-home-pro`: page value "12/14/2022 6:59:59 AM" (UTC) -> 2022-12-13 in America/Los_Angeles; OS build 19043
- `win10-20h2-home-pro`: page value "5/11/2022 6:59:59 AM" (UTC) -> 2022-05-10 in America/Los_Angeles; OS build 19042
- `win10-2004-home-pro`: page value "12/15/2021 6:59:59 AM" (UTC) -> 2021-12-14 in America/Los_Angeles; OS build 19041
- `win10-1909-home-pro`: page value "5/12/2021 6:59:59 AM" (UTC) -> 2021-05-11 in America/Los_Angeles; OS build 18363
- `win10-1903-home-pro`: page value "12/9/2020 6:59:59 AM" (UTC) -> 2020-12-08 in America/Los_Angeles; OS build 18362
- `win10-1809-home-pro`: page value "11/11/2020 6:59:59 AM" (UTC) -> 2020-11-10 in America/Los_Angeles; OS build 17763
- `win10-1803-home-pro`: page value "11/13/2019 6:59:59 AM" (UTC) -> 2019-11-12 in America/Los_Angeles; OS build 17134
- `win10-1709-home-pro`: page value "4/10/2019 6:59:59 AM" (UTC) -> 2019-04-09 in America/Los_Angeles; OS build 16299
- `win10-1703-home-pro`: page value "10/10/2018 6:59:59 AM" (UTC) -> 2018-10-09 in America/Los_Angeles; OS build 15063
- `win10-1607-home-pro`: page value "4/11/2018 6:59:59 AM" (UTC) -> 2018-04-10 in America/Los_Angeles; OS build 14393
- `win10-1511-home-pro`: page value "10/11/2017 6:59:59 AM" (UTC) -> 2017-10-10 in America/Los_Angeles; OS build 10586
- `win10-22h2-ent-edu`: page value "10/15/2025 6:59:59 AM" (UTC) -> 2025-10-14 in America/Los_Angeles; OS build 19045
- `win10-21h2-ent-edu`: page value "6/12/2024 6:59:59 AM" (UTC) -> 2024-06-11 in America/Los_Angeles; OS build 19044
- `win10-21h1-ent-edu`: page value "12/14/2022 6:59:59 AM" (UTC) -> 2022-12-13 in America/Los_Angeles; OS build 19043
- `win10-20h2-ent-edu`: page value "5/10/2023 6:59:59 AM" (UTC) -> 2023-05-09 in America/Los_Angeles; OS build 19042
- `win10-2004-ent-edu`: page value "12/15/2021 6:59:59 AM" (UTC) -> 2021-12-14 in America/Los_Angeles; OS build 19041
- `win10-1909-ent-edu`: page value "5/11/2022 6:59:59 AM" (UTC) -> 2022-05-10 in America/Los_Angeles; OS build 18363
- `win10-1903-ent-edu`: page value "12/9/2020 6:59:59 AM" (UTC) -> 2020-12-08 in America/Los_Angeles; OS build 18362
- `win10-1809-ent-edu`: page value "5/12/2021 6:59:59 AM" (UTC) -> 2021-05-11 in America/Los_Angeles; OS build 17763
- `win10-1803-ent-edu`: page value "5/12/2021 6:59:59 AM" (UTC) -> 2021-05-11 in America/Los_Angeles; OS build 17134
- `win10-1709-ent-edu`: page value "10/14/2020 6:59:59 AM" (UTC) -> 2020-10-13 in America/Los_Angeles; OS build 16299
- `win10-1703-ent-edu`: page value "10/9/2019 6:59:59 AM" (UTC) -> 2019-10-08 in America/Los_Angeles; OS build 15063
- `win10-1607-ent-edu`: page value "4/10/2019 6:59:59 AM" (UTC) -> 2019-04-09 in America/Los_Angeles; OS build 14393
- `win10-1511-ent-edu`: page value "10/11/2017 6:59:59 AM" (UTC) -> 2017-10-10 in America/Los_Angeles; OS build 10586
- `win11-26h2-home-pro`: CORRECTED. The lifecycle page gives "10/10/2028 6:59:59 AM" (UTC), which displays as 2028-10-09, a Monday. The Windows 11 release information page gives 2028-10-10 for the same release (a Tuesday, the monthly update day), and the owner's check found the first value one day off. The row now takes 2028-10-10 from the release information page (SHA-256 `947e75b66d39c149017db976dc7ce93c65e478213c1466ba36620350dc492abf`); OS build 26300.
- `win11-26h1-home-pro`: page value "3/15/2028 6:59:59 AM" (UTC) -> 2028-03-14 in America/Los_Angeles; OS build 28000
- `win11-25h2-home-pro`: page value "10/13/2027 6:59:59 AM" (UTC) -> 2027-10-12 in America/Los_Angeles; OS build 26200
- `win11-24h2-home-pro`: page value "10/14/2026 6:59:59 AM" (UTC) -> 2026-10-13 in America/Los_Angeles; OS build 26100
- `win11-23h2-home-pro`: page value "11/12/2025 6:59:59 AM" (UTC) -> 2025-11-11 in America/Los_Angeles; OS build 22631
- `win11-22h2-home-pro`: page value "10/9/2024 6:59:59 AM" (UTC) -> 2024-10-08 in America/Los_Angeles; OS build 22621
- `win11-21h2-home-pro`: page value "10/11/2023 6:59:59 AM" (UTC) -> 2023-10-10 in America/Los_Angeles; OS build 22000
- `win11-26h2-ent-edu`: page value "10/9/2029 8:00:00 AM" (UTC) -> 2029-10-09 in America/Los_Angeles; OS build 26300
- `win11-26h1-ent-edu`: page value "3/14/2029 6:59:59 AM" (UTC) -> 2029-03-13 in America/Los_Angeles; OS build 28000
- `win11-25h2-ent-edu`: page value "10/11/2028 6:59:59 AM" (UTC) -> 2028-10-10 in America/Los_Angeles; OS build 26200
- `win11-24h2-ent-edu`: page value "10/13/2027 6:59:59 AM" (UTC) -> 2027-10-12 in America/Los_Angeles; OS build 26100
- `win11-23h2-ent-edu`: page value "11/11/2026 6:59:59 AM" (UTC) -> 2026-11-10 in America/Los_Angeles; OS build 22631
- `win11-22h2-ent-edu`: page value "10/15/2025 6:59:59 AM" (UTC) -> 2025-10-14 in America/Los_Angeles; OS build 22621
- `win11-21h2-ent-edu`: page value "10/9/2024 6:59:59 AM" (UTC) -> 2024-10-08 in America/Los_Angeles; OS build 22000

### Not transcribed

- skipped Windows 10 1507 (Home and Pro): the release information page names no OS build for it
- skipped Windows 10 1507 (Enterprise and Education): the release information page names no OS build for it
- Windows Server, Red Hat Enterprise Linux and Ubuntu: no rows yet. They are server operating systems here and do not count as user devices. The Red Hat lifecycle page fetched does not give its dates as text in a table, and the Ubuntu release cycle page gives a month and year only, so no day could be transcribed.
- macOS, iOS, iPadOS and Android: the vendor publishes no end-of-life date. They need no row to be counted; a device on one of them shows "Vendor publishes no end-of-life date: review manually" once a row with no date is added for the release.
