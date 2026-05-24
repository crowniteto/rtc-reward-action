import * as core from '@actions/core';
import * as github from '@actions/github';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

interface RTCTransferResult {
  success: boolean;
  txHash?: string;
  error?: string;
}

interface RTCNodeResponse {
  tx_hash?: string;
  txHash?: string;
  hash?: string;
  error?: string;
}

/**
 * Extract the contributor's RTC wallet address from PR body or .rtc-wallet file
 * Resolution order:
 *   1. .rtc-wallet file in the repo
 *   2. PR body with named field (e.g. "RTC Wallet: RTC7be...")
 *   3. Any RTC address found in PR body
 *   4. Fallback: GitHub username (when username-fallback is enabled)
 */
function extractContributorWallet(): string | null {
  const { payload } = github.context;
  const pr = payload.pull_request as Record<string, unknown> | undefined;
  if (!pr) {
    core.warning('No pull request found in context');
    return null;
  }

  const walletField = core.getInput('wallet-field');
  const walletFile = core.getInput('wallet-file');
  const usernameFallback = core.getInput('username-fallback') === 'true';
  const workspace = process.env.GITHUB_WORKSPACE || '';

  // 1. Try reading from .rtc-wallet file in the repo
  const walletFilePath = path.join(workspace, walletFile);
  if (fs.existsSync(walletFilePath)) {
    const fileContent = fs.readFileSync(walletFilePath, 'utf-8').trim();
    const walletMatch = fileContent.match(/^RTC[0-9a-fA-F]{40}$/m);
    if (walletMatch) {
      core.info(`Found wallet in ${walletFile}: ${walletMatch[0]}`);
      return walletMatch[0];
    }
  }

  // 2. Try extracting from PR body with named field
  const body = (pr.body as string) || '';
  const fieldPattern = new RegExp(
    `${walletField.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[:\\s]+(RTC[0-9a-fA-F]{40})`,
    'i'
  );
  const fieldMatch = body.match(fieldPattern);
  if (fieldMatch) {
    core.info(`Found wallet in PR body (${walletField}): ${fieldMatch[1]}`);
    return fieldMatch[1];
  }

  // 3. Try finding any RTC address in PR body
  const addressMatch = body.match(/RTC[0-9a-fA-F]{40}/);
  if (addressMatch) {
    core.info(`Found wallet address in PR body: ${addressMatch[0]}`);
    return addressMatch[0];
  }

  // 4. Fallback to GitHub username
  if (usernameFallback) {
    const username = (pr.user as Record<string, unknown>)?.login as string | undefined;
    if (username) {
      core.info(`No RTC wallet found. Falling back to GitHub username: ${username}`);
      return username;
    }
  }

  core.warning('No RTC wallet address found in PR body or .rtc-wallet file');
  return null;
}

/**
 * Send RTC transfer via the RustChain node API with retry logic
 */
async function sendRTCTransfer(
  nodeUrl: string,
  fromWallet: string,
  toWallet: string,
  amount: number,
  adminKey: string,
  maxRetries: number = 3
): Promise<RTCTransferResult> {
  const url = `${nodeUrl}/api/transfer`;

  const body = JSON.stringify({
    from: fromWallet,
    to: toWallet,
    amount: amount,
    timestamp: Math.floor(Date.now() / 1000),
  });

  // Sign with HMAC-SHA256 using admin key
  const signature = crypto
    .createHmac('sha256', adminKey)
    .update(body)
    .digest('hex');

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-RTC-Signature': signature,
        },
        body: body,
      });

      if (!response.ok) {
        const errorText = await response.text();
        // Retry on server errors (5xx), fail immediately on client errors (4xx)
        if (response.status >= 500 && attempt < maxRetries) {
          core.warning(`Transfer attempt ${attempt}/${maxRetries} failed with HTTP ${response.status}. Retrying in ${attempt}s...`);
          await new Promise(resolve => setTimeout(resolve, attempt * 1000));
          continue;
        }
        return { success: false, error: `HTTP ${response.status}: ${errorText}` };
      }

      const data = (await response.json()) as RTCNodeResponse;
      return {
        success: true,
        txHash: data.tx_hash || data.txHash || data.hash,
      };
    } catch (error) {
      if (attempt < maxRetries) {
        core.warning(`Transfer attempt ${attempt}/${maxRetries} failed with network error. Retrying in ${attempt}s...`);
        await new Promise(resolve => setTimeout(resolve, attempt * 1000));
        continue;
      }
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  return { success: false, error: `Transfer failed after ${maxRetries} attempts` };
}

/**
 * Post a comment on the PR confirming the reward
 */
async function postRewardComment(
  token: string,
  amount: number,
  walletTo: string,
  txHash?: string,
  dryRun = false
): Promise<void> {
  const octokit = github.getOctokit(token);
  const { owner, repo } = github.context.repo;
  const pr = github.context.payload.pull_request as Record<string, unknown>;
  const prNumber = pr.number as number | undefined;

  if (!prNumber) {
    core.warning('Cannot post comment: no PR number in context');
    return;
  }

  let commentBody: string;

  if (dryRun) {
    commentBody = `## RTC Reward (Dry Run)\n\nThis is a **dry run** - no actual RTC was sent.\n\n| Detail | Value |\n|--------|-------|\n| Amount | ${amount} RTC |\n| To | \`${walletTo}\` |\n| Status | Simulated |\n\n---\n*Powered by [rtc-reward-action](https://github.com/crowniteto/rtc-reward-action)*`;
  } else {
    const txLine = txHash
      ? `| TX Hash | \`${txHash}\` |`
      : '| TX Hash | Pending confirmation |';
    commentBody = `## RTC Reward Sent!\n\n| Detail | Value |\n|--------|-------|\n| Amount | ${amount} RTC |\n| To | \`${walletTo}\` |\n${txLine}\n| Status | Confirmed |\n\nThank you for your contribution!\n\n---\n*Powered by [rtc-reward-action](https://github.com/crowniteto/rtc-reward-action)*`;
  }

  await octokit.rest.issues.createComment({
    owner,
    repo,
    issue_number: prNumber,
    body: commentBody,
  });
}

async function run(): Promise<void> {
  try {
    const nodeUrl = core.getInput('node-url');
    const amount = parseFloat(core.getInput('amount'));
    const walletFrom = core.getInput('wallet-from');
    const adminKey = core.getInput('admin-key');
    const dryRun = core.getInput('dry-run') === 'true';
    const commentReward = core.getInput('comment-reward') === 'true';
    const githubToken = core.getInput('github-token');
    const gracefulFailure = core.getInput('graceful-failure') === 'true';

    // Validate inputs
    if (isNaN(amount) || amount <= 0) {
      throw new Error(`Invalid amount: ${core.getInput('amount')}. Must be a positive number.`);
    }

    // Only run on merged PRs
    const { payload } = github.context;
    const pr = payload.pull_request as Record<string, unknown> | undefined;
    if (!pr) {
      core.info('Not a pull request event. Skipping.');
      core.setOutput('result', 'skipped');
      return;
    }

    if (!pr.merged) {
      core.info('PR was not merged. Skipping reward.');
      core.setOutput('result', 'skipped');
      return;
    }

    const prNumber = pr.number as number;
    const mergedBy = (pr.merged_by as Record<string, unknown>)?.login as string;
    core.info(`PR #${prNumber} was merged by @${mergedBy || 'unknown'}`);
    core.info(`Processing RTC reward: ${amount} RTC from ${walletFrom}`);

    // Extract contributor wallet
    const walletTo = extractContributorWallet();
    if (!walletTo) {
      core.setFailed(
        'Could not find contributor RTC wallet address. ' +
        'Add it to the PR body (e.g. "RTC Wallet: RTC7be68...") or create a .rtc-wallet file in the repo root.'
      );
      core.setOutput('result', 'no-wallet');
      return;
    }

    core.info(`Contributor wallet: ${walletTo}`);

    // Send RTC or simulate
    let txHash: string | undefined;

    if (dryRun) {
      core.info('Dry run mode - simulating transfer');
      txHash = 'DRY_RUN_' + crypto.randomBytes(16).toString('hex');
      core.info(`[DRY RUN] Would send ${amount} RTC from ${walletFrom} to ${walletTo}`);
    } else {
      core.info(`Sending ${amount} RTC from ${walletFrom} to ${walletTo}...`);
      const result = await sendRTCTransfer(nodeUrl, walletFrom, walletTo, amount, adminKey);

      if (!result.success) {
        if (gracefulFailure) {
          // Graceful mode: warn but don't fail the workflow
          core.warning(`RTC transfer failed: ${result.error}. PR merge is unaffected.`);
          core.setOutput('result', 'failed');
          core.setOutput('error', result.error || 'Unknown error');

          // Still post a failure comment
          if (commentReward && githubToken) {
            const octokit = github.getOctokit(githubToken);
            const { owner, repo } = github.context.repo;
            await octokit.rest.issues.createComment({
              owner,
              repo,
              issue_number: prNumber,
              body: `## RTC Reward Failed\n\n| Detail | Value |\n|--------|-------|\n| Amount | ${amount} RTC |\n| To | \`${walletTo}\` |\n| Error | ${result.error} |\n\nThe maintainer has been notified. Please contact them if this persists.\n\n---\n*Powered by [rtc-reward-action](https://github.com/crowniteto/rtc-reward-action)*`,
            });
          }
          return;
        } else {
          core.setFailed(`RTC transfer failed: ${result.error}`);
          core.setOutput('result', 'failed');
          core.setOutput('error', result.error || 'Unknown error');
          return;
        }
      }

      txHash = result.txHash;
      core.info(`Transfer successful! TX Hash: ${txHash}`);
    }

    // Set outputs
    core.setOutput('wallet-to', walletTo);
    core.setOutput('tx-hash', txHash || '');
    core.setOutput('amount-sent', amount.toString());
    core.setOutput('result', dryRun ? 'dry-run' : 'success');

    // Post comment
    if (commentReward && githubToken) {
      await postRewardComment(githubToken, amount, walletTo, txHash, dryRun);
    }
  } catch (error) {
    if (error instanceof Error) {
      core.setFailed(error.message);
    } else {
      core.setFailed('An unexpected error occurred');
    }
    core.setOutput('result', 'error');
  }
}

run();
