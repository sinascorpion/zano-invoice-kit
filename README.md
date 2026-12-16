# Zano Invoice Kit

A small, self-hosted Zano invoicing workspace. Create a unique integrated address per invoice, share it as text or a QR code, and check matching incoming ZANO payments against a local Zano wallet RPC. The public checkout can request a payment through a compatible Zano wallet provider; invoice creation and receipt verification still require the local merchant service.

## Status

Early experimental software. Payment detection has unit tests with mocked wallet responses but has not yet been validated against a live Zano wallet or audited for production use. Verify all payments independently before delivering goods or services.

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

- Supports native ZANO only. No fiat conversion, webhooks, authentication, user accounts, or multi-user use.
- Payment links carry the address, amount and description in their URL fragment: anyone given the link can see and modify these details. The hosted payment page does not verify that a link was created by a particular merchant or verify payment status. Recipients must check the details with the merchant.
- The payment page detects the standard Zano wallet provider and requests general permission before payment; compatible in-app wallet browsers may provide the same interface. It also offers a Zano deep link as a fallback. Wallet-app compatibility varies; the merchant workspace itself remains local-only.
- The application and wallet RPC are loopback-only. Do not expose the server to a network or use it as a public checkout service.
- While the merchant workspace is open, it checks invoices every 20 seconds; manual refresh remains available. `received` requires the receiver wallet to report the required amount with 10 confirmations and can change on a subsequent check after a chain reorganization. The hosted payer page checks a submitted transaction hash with Zano Explorer every 15 seconds but cannot independently verify confidential receipt or its amount. This sends the hash to the public explorer. Explorer availability or sync may affect confirmation reporting.
- Concurrent use by multiple server processes is unsupported; keep one instance per data directory.
- This code is not audited; confirm wallet synchronization and review transactions in the official wallet.

## Verify

```sh
npm test
```

References: [Zano integration guide](https://docs.zano.org/docs/build/exchange-guidelines/multi-assets-custody-guide/) and [HF6 migration guide](https://docs.zano.org/docs/build/exchange-guidelines/HF6-migration-guide/).

## License

MIT
