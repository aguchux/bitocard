# BitoCard VPN for Windows

Planned 29 November 2026, at the owner's request: a small Windows app in which BitoCard's own customers **buy VPN access and connect**, on BitoCard's white-label VPN supply. Nothing is built yet.

The supplier is never named in the app, its installer, its store listing or its errors, as everywhere else (`AGENTS.md`, VPN access).

## What the customer does

1. Installs **BitoCard VPN** and signs in with their bitocard.com account (email and password; the emailed code if the email is not confirmed).
2. With no active VPN access: sees **VPN access, 30 days, up to 10 devices, does not renew**, the price in their wallet's currency, and **Buy**. It is paid from their BitoCard wallet. Short of money, **Add funds** opens bitocard.com's Add funds in the browser, and the app waits for the top-up. Then they confirm with Windows Hello, or their transaction PIN where the PC has no Windows Hello.
3. With access: a country list (flags, cities) and one big **Connect** button, the status (connected, the server and how long), **Disconnect**, the days left, and **Buy another 30 days** near the end.
4. The tray icon shows connected or not, with Connect and Disconnect in its menu. The app can start with Windows and reconnect on its own, both off by default.

## How it fits together

```
BitoCard VPN (Windows)  ──HTTPS──▶  api.bitocard.com  ──Bearer──▶  supplier API v4.1
   Tauri app (UI)                     /v1/store/vpn/*                (reseller token, server-side only)
   + tunnel service (WireGuard)
```

- **The app talks only to BitoCard's API**, with the customer's session sent as `BitoCard-Customer-Session` and the app named in `BitoCard-App: windows/<version>`, as the phone app does. The supplier's reseller token never leaves the API.
- **WireGuard** is the protocol. The supplier gives a WireGuard key per device: up to 10 per account, with the primary key included, matching the 10 devices we sell. It also gives a ready-made `wg0.conf` per server and key. OpenVPN stays available as a fallback (a `.ovpn` file per server and port, with the account's username and password). The supplier's IKEv2 and L2TP have no API, so they are not used.
- **Tunnel:** WireGuard's official Windows tunnel library (`tunnel.dll` with Wintun, from wireguard-windows' embeddable DLL service; MIT and GPL-2.0 parts, whose licences we must follow) runs the connection as a Windows service. It needs an administrator once, at install; after that the app runs as the normal user. The service accepts only configurations the app hands it, for BitoCard's servers.

## API (BitoCard side)

These are new routes for a signed-in customer of bitocard.com's own store (`CustomerGuard`, `@ProductOnly('bitocard')`), left out of the public OpenAPI document. All of them work only while the customer's VPN subscription is active.

| Route | What it does |
|---|---|
| `GET /v1/store/vpn` | The customer's VPN access: none, or the active subscription (ends at, days left, devices used out of 10), plus the product and its price for **Buy** (the existing checkout preview). |
| `GET /v1/store/vpn/servers` | Servers by country and city (cached about 10 minutes from the supplier's `GET /servers`). Only countries, cities and our own IDs are sent; never the supplier's names or IPs. |
| `POST /v1/store/vpn/devices { name }` | Registers this PC as one of the 10 devices: the supplier makes a WireGuard key (`POST /accounts/{id}/wireguard-keys`; the primary key goes to the first device). We store the key's ID and the device's name and return a device ID. Past 10 devices the answer is `device_limit_reached`. |
| `GET /v1/store/vpn/devices`, `DELETE /v1/store/vpn/devices/:id` | The customer's devices; removing one deletes its key at the supplier. The order page shows them too. |
| `POST /v1/store/vpn/devices/:id/config { server_id }` | That device's `wg0.conf` for that server (`GET /accounts/{id}/wireguard-keys/{key}/configuration?server_id=`). Answered `no-store`, never logged or kept by the API; the app keeps it encrypted with Windows DPAPI. |

Buying uses the existing checkout (`POST /v1/store/checkouts` with `preview`, then `quote_id`, paid from the wallet), so the order, provisioning, expiry, refunds and the ledger are unchanged (`VpnService`). When access ends or is refunded, `VpnService` already disables the account at the supplier, so tunnels stop working there. The app also disconnects when the API says the access is over.

Migration: `vpn_devices` (subscription, the supplier's key ID, name, platform, the time it was last given a config, when it was removed).

## The app

- `apps/bitocard-vpn-windows` (`@bitocard/vpn-windows`): Tauri 2 with a small web UI (React, in BitoCard's navy and pink), and the Rust side driving the tunnel service. It reuses the pattern of `apps/udozo-pos-windows`: one window, links outside BitoCard opening in the browser, one copy at a time, and the installer built in GitHub Actions on `windows-latest`.
- Sessions are kept in Windows Credential Manager, never in plain files. The app locks after a few minutes away, unlocked with Windows Hello, as the phone app does.
- Updates: the API's `GET /v1/app/config?platform=windows&version=` (the phone app's update gate), with Settings > Integrations > Mobile app gaining the Windows minimum and latest versions and the download link.
- **Sold through the Microsoft Store** (the owner's decision, 29 November 2026). The listing is BitoCard VPN, from Golojan's Partner Center company account (the one Udozo POS uses).
  - **Submitted as a Win32 app (an MSI installer), not an MSIX.** An MSIX cannot install the Wintun network driver, and running a Windows service from one needs restricted capabilities that Microsoft grants case by case. The Store hosts and installs MSI and EXE apps as they are, so the tunnel service and driver install normally, after one administrator prompt.
  - The Store does **not** sign MSI or EXE submissions: the installer and everything in it must be signed with our own certificate, which must chain to a trusted authority. The Store's own updates then pull our newer signed MSI.
  - The Store's policies for VPN apps apply: the listing says what the app does and what it does not do (no anonymity or "no logs" claims without evidence), a privacy policy link (legals.bitocard.com's privacy notice), and the company account, not a personal one.
  - The app's own update gate stays, so a version that must be replaced (a security fix) is blocked until the Store installs the new one.

## Before it can ship

- [ ] **A code-signing certificate** (OV or EV, in Golojan's name, about US$250–500 a year): the Store requires MSI and EXE submissions, and the tunnel service inside them, to be signed with our own. Bought by the owner.
- [ ] **The Store listing:** the name reserved in Partner Center, screenshots, the age rating, the privacy policy link and the VPN policy answers.
- [ ] **The supplier's written permission** to ship our own branded client on its network. Our VPN plan already lists written resale permission as a launch blocker; this should be covered in the same letter.
- [ ] The VPN launch blockers in `docs/BITOCARD_VPN_IMPLEMENTATION_PLAN.md` (terms, privacy, logging answers, approved markets). The app makes no privacy, logging or speed claims until those are cleared.
- [ ] The privacy notice's VPN section to cover the app: the device name kept, and that the app talks to BitoCard only.

## Build order

1. **API:** `vpn_devices`, the five routes, the adapter's servers, WireGuard keys and configurations, and tests against a fake of the supplier.
2. **The app:** sign in, the access screen, buying from the wallet, the server list, and Connect and Disconnect through the tunnel service, with the tray icon.
3. **Packaging:** the signed MSI with the tunnel service, the update gate, and the Store submission (with a bitocard.com page linking to the Store listing).
4. **Pilot:** with internal accounts and a small supplier balance, on a few PCs, before any market is opened.
