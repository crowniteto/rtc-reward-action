# RTC Reward Action

A GitHub Action that automatically awards RTC (RustChain Token) when a pull request is merged. Any open source project can add this to reward contributors with crypto - zero setup beyond one YAML file.

## Features

- **Configurable RTC amount** per merged PR
- **Smart wallet resolution** - reads contributor wallet from PR body, `.rtc-wallet` file, or falls back to GitHub username
- **PR comment confirmation** - posts a comment on the PR confirming payment
- **Dry-run mode** - simulate rewards without sending actual RTC (great for testing)
- **Graceful failure handling** - if the RTC transfer fails, the PR merge is unaffected
- **Custom wallet field** - configure the field name used to look up wallets

## Usage

Add this workflow to your repository:

```yaml
# .github/workflows/rtc-reward.yml
name: RTC Reward
on:
  pull_request:
    types: [closed]

jobs:
  reward:
    if: github.event.pull_request.merged == true
    runs-on: ubuntu-latest
    steps:
      - uses: crowniteto/rtc-reward-action@v1
        with:
          node-url: 'https://rustchain.org/api'
          amount: '5'
          wallet-from: 'project-fund'
          admin-key: ${{ secrets.RTC_ADMIN_KEY }}
```

## Inputs

| Input | Required | Default | Description |
|-------|----------|---------|-------------|
| `node-url` | Yes | - | RustChain node URL for submitting transactions |
| `amount` | Yes | `5` | Amount of RTC to award per merged PR |
| `wallet-from` | Yes | - | Source wallet name to send RTC from |
| `admin-key` | Yes | - | Admin key for authorizing the transfer (use secrets!) |
| `wallet-field` | No | `rtc-wallet` | Field name for wallet lookup in PR body / .rtc-wallet |
| `dry-run` | No | `false` | Simulate the reward without sending actual RTC |
| `comment-on-pr` | No | `true` | Post a comment on the PR confirming payment |
| `github-token` | No | `${{ github.token }}` | Token for posting PR comments |

## Outputs

| Output | Description |
|--------|-------------|
| `result` | `success`, `dry-run`, or `failed` |
| `wallet-to` | The resolved contributor wallet name |
| `amount` | The amount of RTC sent (or would be sent) |
| `tx-hash` | Transaction hash (on success) |
| `error` | Error message (on failure) |

## How Contributors Specify Their Wallet

Contributors can specify their RTC wallet in three ways (checked in order):

### 1. HTML comment in PR body (preferred)

```markdown
<!-- rtc-wallet: my-wallet-name -->

This PR fixes the login bug by...
```

### 2. Plain text in PR body

```markdown
rtc-wallet: my-wallet-name

This PR fixes the login bug by...
```

### 3. `.rtc-wallet` file in the PR branch

JSON format:
```json
{"rtc-wallet": "my-wallet-name"}
```

Or plain text:
```
my-wallet-name
```

### 4. Fallback: GitHub username

If none of the above are found, the contributor's GitHub username is used as their wallet name.

## Dry Run Mode

Test the action without sending real RTC:

```yaml
- uses: crowniteto/rtc-reward-action@v1
  with:
    node-url: 'https://rustchain.org/api'
    amount: '5'
    wallet-from: 'project-fund'
    admin-key: ${{ secrets.RTC_ADMIN_KEY }}
    dry-run: 'true'
```

This will resolve the wallet and post a simulated comment, but no RTC will be transferred.

## Security Notes

- **Never** hardcode `admin-key` in your workflow file. Always use GitHub Secrets.
- The action marks the resolved wallet as a secret to prevent it from appearing in logs.
- Transfer failures do not block PR merges - the action warns but does not fail the workflow.

## Example PR Comment

On successful transfer:

> **RTC Reward Sent!**
>
> | Detail | Value |
> |--------|-------|
> | Amount | 5 RTC |
> | To | contributor-wallet |
> | From | project-fund |
> | Status | Confirmed |
> | TX | `abc123...` |
>
> Thank you for your contribution!

## License

MIT
