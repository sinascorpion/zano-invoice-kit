# Zano Invoice Kit

## Experimental merchant gateway

The repository includes an experimental single-merchant server with checkout creation, payment monitoring, signed webhooks and a fixed return URL. It is not audited or production ready. See [the merchant gateway setup guide](GATEWAY.md) for requirements, API examples, verification, limitations, and security considerations. The [interactive demo](https://zanoinvoice.vercel.app/gateway-demo) is a simulation and does not take or verify payments.

Create Zano invoices on the public website without running a node. Connect a compatible Zano wallet or enter a public receiving address, then create and share a payment link or QR. Invoices are stored in the browser on that device. The public website does not currently verify confidential receipt; check your receiving wallet. An optional self-hosted workspace can monitor incoming wallet payments.

## Status

Early experimental software. Payment detection has automated tests and limited testing against a live wallet; a fresh end-to-end payment through the merchant gateway and watch-only wallet support have not yet been validated. The software has not been audited for production use. Verify all payments independently before delivering goods or services.

## Use the website

Open https://zanoinvoice.vercel.app, connect a compatible Zano wallet or enter a standard Zano receiving address, and create an invoice. No wallet secret or seed phrase is needed. The site sends the public address and a random payment ID to the public Zano node to cross-check address generation. If the node is unavailable, the server uses the official Zano address library instead. The site and node can see that address and payment ID. Your invoice data remains in browser storage, which can be lost when browser data is cleared. The public workspace cannot automatically verify confidential payments or show a verified Received status.

## Run locally

Requirements: Node.js 20+, a synchronized Zano `simplewallet` with RPC enabled on the same machine, and a Zano daemon reachable by the wallet (which may be a remote node). Follow the [official wallet RPC guide](https://docs.zano.org/docs/build/rpc-api/overview/) and keep RPC bound to loopback. Never expose wallet RPC to the public internet.

```sh
npm install
npm start
```

Open http://127.0.0.1:3000. The default wallet endpoint is `http://127.0.0.1:11212/json_rpc`; set `ZANO_WALLET_RPC` to another **local HTTP** endpoint if necessary. No seed phrase is requested. Invoices are stored in `data/invoices.json`; back it up securely because it contains payment details and identifiers.

For a wallet configured with JWT authentication, set `ZANO_JWT_SECRET_FILE` to the absolute path of a local file containing the wallet's RPC authentication secret. The server reads it once into memory and signs short-lived requests. Keep the file private and never commit or upload it; this secret grants access to the wallet RPC. For example, on PowerShell:

```powershell
$env:ZANO_WALLET_RPC = 'http://127.0.0.1:12234/json_rpc'
$env:ZANO_JWT_SECRET_FILE = 'C:\path\to\private-secret.txt'
npm start
```

Each invoice gets a cryptographically random 8-byte payment ID checked against existing IDs. Payment checks use HF6 `get_recent_txs_and_info3`, group by payment ID and native ZANO asset ID, and require 10 confirmations with no unlock time. Partial payments are tracked. The app scans at most 999 recent transfers and refuses a check if the scan window may be incomplete. Amounts in a wallet JSON response outside JavaScript's safe integer range are refused, rather than silently rounded.

## Limitations

- The local invoice workspace supports native ZANO only and has no fiat conversion, webhooks, authentication, user accounts, or multi-user use. The separate experimental merchant gateway provides authenticated checkout creation and signed webhooks.
- Payment links carry the address, amount and description in their URL fragment: anyone given the link can see and modify these details. The hosted payment page does not verify that a link was created by a particular merchant or verify payment status. Recipients must check the details with the merchant.
- The payment page detects the standard Zano wallet provider and requests general permission before payment; compatible in-app wallet browsers may provide the same interface. It also offers a Zano deep link as a fallback. Wallet-app compatibility varies. The website can create invoices but the merchant service is still required for automated receipt verification.
- The application and wallet RPC are loopback-only. Do not expose the server to a network or use it as a public checkout service.
- While the merchant workspace is open, it checks invoices every 20 seconds; manual refresh remains available. `received` requires the receiver wallet to report the required amount with 10 confirmations and can change on a subsequent check after a chain reorganization. The hosted payer page checks a submitted transaction hash with Zano Explorer every 15 seconds but cannot independently verify confidential receipt or its amount. This sends the hash to the public explorer. Explorer availability or sync may affect confirmation reporting.
- Concurrent use by multiple server processes is unsupported; keep one instance per data directory.
- This code is not audited; confirm wallet synchronization and review transactions in the official wallet.

## Verify

The full test suite requires Node.js 24 or later because the experimental gateway uses SQLite.

```sh
npm test
```

References: [Zano integration guide](https://docs.zano.org/docs/build/exchange-guidelines/multi-assets-custody-guide/) and [HF6 migration guide](https://docs.zano.org/docs/build/exchange-guidelines/HF6-migration-guide/).

## License

MIT
