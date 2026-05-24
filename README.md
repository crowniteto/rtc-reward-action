# RTC Reward Action

A GitHub Action that automatically awards **RTC (RustChain Token)** to contributors when their pull requests are merged. Turn any GitHub repository into a bounty platform — add one YAML file and contributors earn crypto for merged PRs.

## Features

- Configurable RTC amount per merge
- Multiple wallet discovery methods — reads from PR body, `.rtc-wallet` file, or GitHub username fallback
- Posts confirmation comment on the merged PR with markdown table
- Dry-run mode for safe testing without sending tokens
- HMAC-SHA256 signed transfers for secure authentication
- Retry logic with exponential backoff for transient failures
- Graceful failure mode — transfer failure doesn't block the workflow
- Works with any RustChain node

## Quick Start

### 1. Add the workflow to your repo

```yaml
# .github/workflows/rtc-reward.yml
name: RTC Reward on Merge

on:
  pull_request:
    types: [closed]

jobs:
  reward:
    if: github.event.pull_request.merged == true
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Award RTC
        uses: crowniteto/rtc-reward-action@v1
        with:
          node-url: https://rustchain.org
          amount: 5
          wallet-from: project-fund
          admin-key: ${{ secrets.RTC_ADMIN_KEY }}
          comment-reward: true
          github-token: ${{ secrets.GITHUB_TOKEN }}
```

### 2. Add your secret

Go to **Settings > Secrets and variables > Actions** and add:

- `RTC_ADMIN_KEY` — your RustChain admin key for authorizing transfers

### 3. Contributors add their wallet

**Option A:** In the PR body:
```
RTC Wallet: RTC7be68f41360f8edc9013fd6cb997b6b07a45e57a
```

**Option B:** A `.rtc-wallet` file in the repo root:
```
RTC7be68f41360f8edc9013fd6cb997b6b07a45e57a
```

**Option C:** Set `username-fallback: true` and the GitHub username will be used automatically.

## Inputs

| Input | Description | Required | Default |
|-------|-------------|----------|---------|
| `node-url` | RustChain node URL | Yes | `https://rustchain.org` |
| `amount` | RTC amount per merged PR | Yes | `5` |
| `wallet-from` | Source wallet for transfers | Yes | — |
| `admin-key` | Admin key (use secrets!) | Yes | — |
| `wallet-field` | PR body field name for wallet | No | `RTC Wallet` |
| `wallet-file` | Path to `.rtc-wallet` file | No | `.rtc-wallet` |
| `username-fallback` | Fall back to GitHub username if no wallet found | No | `false` |
| `dry-run` | Simulate without sending | No | `false` |
| `comment-reward` | Post confirmation comment | No | `true` |
| `graceful-failure` | Don't fail workflow on transfer error | No | `false` |
| `github-token` | Token for posting comments | No | `${{ github.token }}` |

## Outputs

| Output | Description |
|--------|-------------|
| `result` | Result of the action: `success`, `dry-run`, `failed`, `no-wallet`, `skipped`, or `error` |
| `wallet-to` | Contributor's wallet address |
| `tx-hash` | Transaction hash of the transfer |
| `amount-sent` | Amount of RTC sent |
| `error` | Error message if the transfer failed |

## Wallet Resolution Priority

1. `.rtc-wallet` file in the repo (requires `actions/checkout`)
2. Named field in PR body (e.g. `RTC Wallet: RTC7be68...`)
3. Any RTC address found anywhere in PR body
4. GitHub username fallback (when `username-fallback` is enabled)

## Dry Run Mode

Set `dry-run: true` to test the action without sending real RTC:

```yaml
- uses: crowniteto/rtc-reward-action@v1
  with:
    dry-run: true
    amount: 5
    wallet-from: test-fund
    admin-key: test-key
```

The action will log what it *would* do and post a "dry run" comment on the PR.

## Graceful Failure Mode

Set `graceful-failure: true` so that a failed RTC transfer doesn't break your merge workflow:

```yaml
- uses: crowniteto/rtc-reward-action@v1
  with:
    graceful-failure: true
    amount: 5
    wallet-from: project-fund
    admin-key: ${{ secrets.RTC_ADMIN_KEY }}
```

When a transfer fails in graceful mode, the action:
- Posts a failure comment on the PR with the error details
- Sets `result` output to `failed` and `error` output to the error message
- Does **not** call `core.setFailed()` — the workflow continues

## Retry Logic

The action automatically retries failed transfers:
- Up to 3 attempts with linear backoff (1s, 2s, 3s)
- Retries on server errors (5xx) and network failures
- Fails immediately on client errors (4xx)

## Example Comments

**Successful transfer:**

> ## RTC Reward Sent!
>
> | Detail | Value |
> |--------|-------|
> | Amount | 5 RTC |
> | To | `RTC7be68f41360f8edc9013fd6cb997b6b07a45e57a` |
> | TX Hash | `abc123...` |
> | Status | Confirmed |
>
> Thank you for your contribution!

**Failed transfer (graceful mode):**

> ## RTC Reward Failed
>
> | Detail | Value |
> |--------|-------|
> | Amount | 5 RTC |
> | To | `RTC7be68f41360f8edc9013fd6cb997b6b07a45e57a` |
> | Error | HTTP 503: Service unavailable |
>
> The maintainer has been notified. Please contact them if this persists.

## Security

- The `admin-key` should **always** be stored as a GitHub Secret — never hard-coded
- Transfers are signed with HMAC-SHA256 using the admin key
- The action only runs on merged PRs (not closed/rejected ones)
- Wallet addresses must match the `RTC[0-9a-fA-F]{40}` format (unless using username fallback)

## License

MIT
