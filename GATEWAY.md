# Experimental merchant gateway

This is a **single-merchant, single-process prototype**, not audited or ready for production funds. It creates ZANO checkouts through a locally connected Zano wallet, polls that wallet, and notifies a configured merchant webhook when payment status changes. It is separate from the public browser-only invoice workspace. No payment is verified by Vercel or a public node alone. The gateway must stay running with its wallet and persistent storage for monitoring to continue.

## What was tested in the earlier prototype

- The earlier prototype had an automated local integration test covering authenticated creation, concurrent idempotent retry, conflicting key, payment page and QR, partial and unconfirmed payment, 10-confirmation settlement, fixed return, signed webhook, retry and reversal to confirming. These results do not validate the later reference-node, pagination, or isolated-install changes.
- A local test created a new invoice through a real Freedom wallet RPC, then imported the payment ID of a previously paid 0.001 ZANO invoice into the test database. The live wallet reported that historical payment as confirmed, the test merchant received a correctly signed notification and the return endpoint responded. This was **not a fresh end-to-end payment through a new gateway checkout**; a watch-only wallet and mobile wallets have not been tested for this gateway.
- The public demo is simulated and does not call the merchant gateway.

## Before starting

1. Use a VPS with Node.js 24 and a persistent local filesystem. Run exactly **one** gateway process per database and wallet. Back up the SQLite database consistently, including its WAL files, and protect backups: they contain payment details. Avoid shared/network filesystems.
2. Install a supported Zano `simplewallet` and prepare a watch-only copy of the receiving wallet where supported. See [Zano's watch-only wallet instructions](https://docs.zano.org/docs/use/wallets/using-zano-cli-wallet-ubuntu/#watch-only-wallets). Never give the gateway a seed phrase or spend key. Verify that your wallet version supports `make_integrated_address`, `split_integrated_address`, `getaddress` and `get_recent_txs_and_info3` in watch-only mode; those combined calls have not been verified against a live wallet. The gateway now checks the decoded payment ID and receiving address before saving a newly created checkout.
3. Keep the wallet RPC bound to `127.0.0.1`. The wallet may connect to a remote daemon via its `--daemon-address` option, so a full node is not required on the VPS. [Zano public nodes](https://docs.zano.org/docs/build/public-nodes/) are development infrastructure, may be unavailable or dishonest, and are not recommended by Zano for critical services. Do not send wallet secrets to public nodes. Check wallet synchronization and network health independently.
4. Arrange an HTTPS reverse proxy for the public checkout host and restrict access to `/v1/` to your shop's backend wherever possible. The gateway itself listens only on `127.0.0.1`; never expose wallet RPC or the gateway's plain HTTP port directly to the internet. Configure firewall, rate limiting, service supervision, disk monitoring and secret management separately. HTTPS is required for public URLs.

## Install and configure

```sh
git clone https://github.com/sinascorpion/zano-invoice-kit.git
cd zano-invoice-kit
```

For a gateway-only installation, copy `gateway.mjs`, `lib.mjs`, and the two files in `deploy/merchant-package/` into a separate application directory, then run `npm ci --omit=dev --ignore-scripts` in that directory. This installs the gateway's QR dependency without the website's `@zano-project/zano-utils-js` dependency tree. Review the lockfile and dependency advisories for the exact versions you deploy. This isolated installation has not yet been tested. The browser invoice site and the complete development test suite still require the root dependencies; their SDK vulnerabilities are not fixed by this separation.

Create strong independent secrets in your server's secret manager. The following illustrates environment variable **names**; replace the placeholders using a private method, never commit them or include them in browser code. Environment variables may be readable by privileged processes. The merchant controls both fixed URLs; checkout requests cannot choose their own webhook or redirect destination.

```sh
export GATEWAY_PUBLIC_URL='https://checkout.example.com'
export GATEWAY_WEBHOOK_URL='https://shop.example.com/api/zano-webhook'
export GATEWAY_RETURN_URL='https://shop.example.com/payment-return'
export GATEWAY_API_KEY='<at-least-32-random-characters>'
export GATEWAY_WEBHOOK_SECRET='<another-at-least-32-random-characters>'
export ZANO_WALLET_RPC='http://127.0.0.1:11212/json_rpc'
export GATEWAY_REFERENCE_RPC='https://reference-node.example.com/json_rpc'
export GATEWAY_DB='/srv/zano-gateway/gateway.sqlite'
node gateway.mjs
```

Ensure `/srv/zano-gateway` exists, is writable only by the service user, and has room for SQLite. `GATEWAY_PORT` defaults to 3100. `GATEWAY_REFERENCE_RPC` must point to a trusted, independently operated Zano daemon JSON-RPC endpoint using HTTPS (or local loopback HTTP). On each check the gateway requests public `getinfo` data, requires a recent block timestamp, and compares daemon and wallet heights within three blocks. No wallet JWT or wallet transaction data is sent to the reference daemon. If the reference is absent, unavailable, stale, or too far from the wallet height, previously confirmed checkouts report `verification_unavailable` rather than `confirmed`. The node can see the gateway's IP and request timing. A single reference can lie or share the wallet's chain fork; this comparison does not prove chain identity or full synchronization. Use infrastructure you trust and independent monitoring. The reference check is new and has not been tested.

For a Freedom/Companion wallet that uses JWT, point `ZANO_JWT_SECRET_FILE` to a private file accessible only to the service user; the gateway reads the file into memory. For a wallet RPC without JWT, omit that variable. This JWT secret is unrelated to the merchant API and webhook secrets.

Configure your HTTPS reverse proxy to forward `https://checkout.example.com` to `http://127.0.0.1:3100`. The exact configuration depends on your host; a Caddy example is provided below. Do not enable a public demonstration server containing real merchant credentials.

## Linux service and HTTPS proxy examples

The repository includes **examples** in `deploy/` for a single Linux VPS using systemd and Caddy. Review and adapt them to your environment; they do not install or configure the wallet, firewall, backups, monitoring, DNS, or shop backend. These examples and the latest gateway changes have not yet been tested end-to-end.

1. Install Node.js 24 at `/usr/bin/node` (or change `ExecStart` in the unit), Git, and Caddy from their official sources. Point `checkout.example.com` to the server and allow HTTPS through your firewall.
2. Create an unprivileged `zano-gateway` user and group. Copy `gateway.mjs`, `lib.mjs`, and `deploy/merchant-package/package.json` plus `package-lock.json` into `/opt/zano-invoice-kit`, then run `npm ci --omit=dev --ignore-scripts` in that directory. The installed source must be readable by the service account. Avoid making application code writable by the service account.
3. Create `/var/lib/zano-gateway` owned by `zano-gateway` with mode `0700`. Create `/etc/zano-gateway`, copy `deploy/gateway.env.example` to `/etc/zano-gateway/gateway.env`, and replace every example value. Generate two independent random secrets of at least 32 characters. Restrict the configuration to root and the service account; never use the example placeholders.
4. Configure and synchronize the wallet separately with its RPC bound to `127.0.0.1`. If JWT is enabled, place its secret in a separate private file, grant the service account read access, and set `ZANO_JWT_SECRET_FILE` to that file in the environment file. Do not put a seed phrase or spend key there.
5. Copy `deploy/zano-gateway.service` to `/etc/systemd/system/zano-gateway.service`, adapt paths and user if necessary, then run `sudo systemctl daemon-reload` and `sudo systemctl enable --now zano-gateway`. Inspect `systemctl status zano-gateway` and `journalctl -u zano-gateway` for startup errors. Keep exactly one gateway instance connected to a given database.
6. Copy and adapt `deploy/Caddyfile.example` into your Caddy configuration. Replace the hostname and the documentation-only IP `203.0.113.10` with the shop backend's actual stable public IP; include all necessary IPv4/IPv6 addresses and take proxies into account. Protect `/v1/` with firewall rules in addition to the API key. Reload Caddy using your system's documented method. Do not expose the wallet RPC or port 3100 publicly.
7. Configure the shop backend to create an order and save its returned checkout ID, then implement webhook verification and authenticated status checks as described below. Keep the service, wallet, and persistent database running; Vercel alone cannot monitor the wallet. Verify wallet sync against a trusted source independently before using any status for order fulfilment.

## Create a checkout

From the **shop server**, not the browser, call:

```sh
curl -X POST 'https://checkout.example.com/v1/checkouts' \
  -H "Authorization: Bearer $GATEWAY_API_KEY" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: order_1234567890123456' \
  -d '{"orderId":"order-123","amount":"0.001"}'
```

Store the returned `id`, `orderId`, `amount` and `checkoutUrl` in the shop's database; redirect the customer to `checkoutUrl`. Amount is a decimal string in ZANO, up to 12 fractional digits and at most JavaScript's safe integer number of atomic units (about 9007 ZANO). Use a new 16–128 character alphanumeric, underscore or hyphen idempotency key for each order attempt. Repeating the same key and order returns the existing checkout; using it for a different order returns HTTP 409. API authentication uses the `Authorization: Bearer` header.

`GET /v1/checkouts/{id}` with the same bearer token returns current server-side status and transaction data. Statuses include `awaiting`, `partial`, `confirming`, `confirmed` and `verification_unavailable`. The checkout page shows a QR and Zano payment URI; compatibility with individual wallets must be tested. The return link is enabled only for a currently checked `confirmed` invoice and always redirects to the server's fixed `GATEWAY_RETURN_URL` with `checkout_id`. A redirect is **not proof** of payment: the shop must call its backend, authenticate to the gateway and check that order ID, amount, asset and status match its own records.

## Webhook verification

The gateway sends `POST` JSON events to the fixed webhook URL. `x-zano-event-id` repeats the event ID contained in the signed JSON body; `x-zano-timestamp` is the UNIX timestamp of that delivery. The lowercase hex `x-zano-signature` is HMAC-SHA256 over the UTF-8 bytes `timestamp + '.' + raw_request_body`, keyed by `GATEWAY_WEBHOOK_SECRET`. Verify it with constant-time comparison on the **raw** body, reject old timestamps, parse the signed JSON, require its `id` to equal the header, and deduplicate using the signed body ID in durable storage. The event-ID header by itself is not covered by the signature. Return 2xx promptly; other responses and timeouts are retried with backoff, including while wallet polling is unavailable. Events can be duplicated or arrive out of order. Treat them as wake-up notifications: query the authenticated checkout status and match it with your own order before any fulfilment. Handle a later downgrade due to chain reorganization.

Example verification logic for a Node merchant server after collecting the exact raw body:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';
function verify(timestamp, signature, rawBody, secret) {
  if (!/^\d+$/.test(timestamp || '') || !/^[a-f0-9]{64}$/.test(signature || '')) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = createHmac('sha256', secret).update(timestamp + '.').update(rawBody).digest();
  const supplied = Buffer.from(signature, 'hex');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
```

## Current limitations

- Prototype only: no independent security audit, production hardening, merchant account system, multi-merchant isolation, administration UI, plugin or automatic provisioning. The live site is not connected to this service.
- 10 confirmations are required; only native ZANO is supported. The experimental history scanner pages through confirmed transfers (up to 100 pages of 1000 entries), rejects duplicates and some changes observed during pagination, and fails closed if a page is invalid or the limit is reached. It rescans the full history each polling cycle, so large wallets may be slow or overload the RPC. The scan is not an atomic wallet snapshot; the safeguards do not eliminate every possible concurrent change or reorganization. Unconfirmed mempool payments are intentionally omitted and may remain `awaiting` until included in a block. Unsafe numeric values are rejected. The reference-height, block-time and pagination changes are untested and cannot establish that two nodes follow the same chain or are honest. Wallet/node outages or an unsynchronized wallet may delay or invalidate status. The API reports `verification_unavailable` for a confirmed payment if the reference check fails or the last successful check is over 90 seconds old. `GATEWAY_POLL_MS` defaults to 20000 and must be between 1000 and 30000.
- No invoice expiry, excess/late-payment reconciliation workflow, refund support, database migration system or transactionally exactly-once fulfilment. SQLite and the webhook queue are single-process. A callback can be delayed, repeated, or reordered. A valid webhook, a transaction hash, or a redirect alone is not proof of settlement.
- The wallet RPC can be powerful. Limit access, use a watch-only wallet where supported, and don't expose the RPC endpoint. A watch-only wallet and view key can reveal sensitive transaction history even though they cannot spend funds.
- `npm audit` has reported vulnerabilities in transitive dependencies of `@zano-project/zano-utils-js`. Review and resolve them before public operation. The version and impact may change over time.

## Research notes and remaining work

- [Zano's wallet history API](https://docs.zano.org/docs/build/rpc-api/develop/wallet-rpc-api/get_recent_txs_and_info3/) supports `count` and `offset`, but unconfirmed transactions are omitted when `offset` is nonzero. The experimental pagination path therefore requests confirmed history only; handling pool transactions separately and providing a consistent snapshot remain outstanding.
- [Zano's daemon `getinfo` documentation](https://docs.zano.org/docs/build/rpc-api/daemon-rpc-api/getinfo/) describes `height` and the optional `last_block_timestamp` fields used by the experimental reference check. Height and time agreement is not a cryptographic proof that a wallet is on the canonical chain.
- [Zano's watch-only wallet guide](https://docs.zano.org/docs/build/exchange-guidelines/signing-transactions-offline/) explains that a watch-only wallet has no spend secret and has special key-image, backup, and shutdown requirements. It does not by itself establish compatibility with every RPC used by this gateway; that remains unverified.
- The website SDK dependency currently requests legacy Axios and other vulnerable transitive versions. The gateway-only installation isolates that SDK from the merchant runtime but does not remediate the website or establish that the remaining dependencies have no advisories. A forced major-version override or replacement without compatibility and supply-chain review could break invoice address generation.
- The reference check, pagination, and gateway-only installation are untested changes. Existing gateway tests need updating for `GATEWAY_REFERENCE_RPC` and the confirmed-only paginated history response before the feature can be considered validated.
