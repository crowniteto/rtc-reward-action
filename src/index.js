const core = require("@actions/core");
const github = require("@actions/github");
const https = require("https");
const http = require("http");

async function resolveWallet(context, octokit) {
  const walletField = core.getInput("wallet-field") || "rtc-wallet";
  const pr = context.payload.pull_request;
  const body = pr.body || "";

  const htmlCommentRegex = new RegExp(
    "<!--\\s*" + walletField + "\\s*:\\s*([a-zA-Z0-9_-]+)\\s*-->"
  );
  const htmlMatch = body.match(htmlCommentRegex);
  if (htmlMatch) return htmlMatch[1];

  const plainRegex = new RegExp(
    walletField + "\\s*:\\s*([a-zA-Z0-9_-]+)"
  );
  const plainMatch = body.match(plainRegex);
  if (plainMatch) return plainMatch[1];

  try {
    const headRepo = pr.head.repo.full_name;
    const headRef = pr.head.ref;
    const { data: fileContent } = await octokit.rest.repos.getContent({
      owner: headRepo.split("/")[0],
      repo: headRepo.split("/")[1],
      path: ".rtc-wallet",
      ref: headRef,
    });
    if (fileContent.content) {
      const decoded = Buffer.from(fileContent.content, "base64").toString("utf-8").trim();
      try {
        const json = JSON.parse(decoded);
        if (json[walletField]) return json[walletField];
      } catch {
        return decoded.split("\n")[0].trim();
      }
    }
  } catch (e) {
    core.debug(".rtc-wallet file not found: " + e.message);
  }

  const fallback = pr.user.login;
  core.info("No wallet specified. Falling back to GitHub username: " + fallback);
  return fallback;
}

async function sendRTC(nodeUrl, walletFrom, walletTo, amount, adminKey) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      from: walletFrom,
      to: walletTo,
      amount: parseInt(amount, 10),
      key: adminKey,
    });

    const url = new URL(nodeUrl);
    const options = {
      hostname: url.hostname,
      port: url.port || (url.protocol === "https:" ? 443 : 80),
      path: "/api/v1/transfer",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(payload),
      },
      rejectUnauthorized: false,
    };

    const transport = url.protocol === "https:" ? https : http;
    const req = transport.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve({ success: true, data: JSON.parse(data) });
        } else {
          reject(new Error("RTC transfer failed: HTTP " + res.statusCode + " - " + data));
        }
      });
    });

    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

async function postComment(octokit, context, message) {
  const pr = context.payload.pull_request;
  await octokit.rest.issues.createComment({
    owner: context.repo.owner,
    repo: context.repo.repo,
    issue_number: pr.number,
    body: message,
  });
}

async function run() {
  try {
    const nodeUrl = core.getInput("node-url", { required: true });
    const amount = core.getInput("amount", { required: true });
    const walletFrom = core.getInput("wallet-from", { required: true });
    const adminKey = core.getInput("admin-key", { required: true });
    const dryRun = core.getInput("dry-run") === "true";
    const commentOnPr = core.getInput("comment-on-pr") !== "false";
    const token = core.getInput("github-token");
    const context = github.context;

    if (!context.payload.pull_request) {
      core.setFailed("This action must run on pull_request events.");
      return;
    }

    const pr = context.payload.pull_request;
    if (!pr.merged) {
      core.info("PR was not merged. Skipping reward.");
      return;
    }

    const octokit = github.getOctokit(token);
    const walletTo = await resolveWallet(context, octokit);
    core.info("Contributor wallet resolved: " + walletTo);
    core.setSecret(walletTo);

    const amountNum = parseInt(amount, 10);
    if (isNaN(amountNum) || amountNum <= 0) {
      core.setFailed("Invalid amount: " + amount + ". Must be a positive integer.");
      return;
    }

    if (dryRun) {
      core.info("[DRY RUN] Would send " + amountNum + " RTC from " + walletFrom + " to " + walletTo);
      if (commentOnPr) {
        await postComment(octokit, context,
          "**RTC Reward (Dry Run)**\n\n" +
          "| Detail | Value |\n|--------|-------|\n" +
          "| Amount | " + amountNum + " RTC |\n" +
          "| To | " + walletTo + " |\n" +
          "| From | " + walletFrom + " |\n" +
          "| Status | Simulated |\n\n" +
          "This was a dry run. No RTC was transferred.\n" +
          "Powered by [rtc-reward-action](https://github.com/crowniteto/rtc-reward-action)"
        );
      }
      core.setOutput("result", "dry-run");
      core.setOutput("wallet-to", walletTo);
      core.setOutput("amount", amountNum.toString());
      return;
    }

    try {
      const result = await sendRTC(nodeUrl, walletFrom, walletTo, amount, adminKey);
      core.info("RTC transfer successful: " + JSON.stringify(result.data));

      if (commentOnPr) {
        await postComment(octokit, context,
          "**RTC Reward Sent!**\n\n" +
          "| Detail | Value |\n|--------|-------|\n" +
          "| Amount | " + amountNum + " RTC |\n" +
          "| To | " + walletTo + " |\n" +
          "| From | " + walletFrom + " |\n" +
          "| Status | Confirmed |\n" +
          "| TX | `" + (result.data.tx_hash || "pending") + "` |\n\n" +
          "Thank you for your contribution!\n" +
          "Powered by [rtc-reward-action](https://github.com/crowniteto/rtc-reward-action)"
        );
      }

      core.setOutput("result", "success");
      core.setOutput("tx-hash", result.data.tx_hash || "pending");
      core.setOutput("wallet-to", walletTo);
      core.setOutput("amount", amountNum.toString());
    } catch (transferError) {
      core.error("RTC transfer failed: " + transferError.message);

      if (commentOnPr) {
        await postComment(octokit, context,
          "**RTC Reward Failed**\n\n" +
          "| Detail | Value |\n|--------|-------|\n" +
          "| Amount | " + amountNum + " RTC |\n" +
          "| To | " + walletTo + " |\n" +
          "| Error | " + transferError.message + " |\n\n" +
          "The maintainer has been notified. Please contact them if this persists.\n" +
          "Powered by [rtc-reward-action](https://github.com/crowniteto/rtc-reward-action)"
        );
      }

      core.setOutput("result", "failed");
      core.setOutput("error", transferError.message);
      core.warning("RTC transfer failed but PR merge is unaffected: " + transferError.message);
    }
  } catch (error) {
    core.setFailed("Action failed: " + error.message);
  }
}

run();
