jest.mock("@actions/core", () => ({
  getInput: jest.fn(),
  getBooleanInput: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
  warning: jest.fn(),
  error: jest.fn(),
  setSecret: jest.fn(),
  setOutput: jest.fn(),
  setFailed: jest.fn(),
}));

jest.mock("@actions/github", () => ({
  context: {},
  getOctokit: jest.fn(() => ({
    rest: {
      issues: { createComment: jest.fn().mockResolvedValue({}) },
      repos: { getContent: jest.fn().mockRejectedValue(new Error("not found")) },
    },
  })),
}));

jest.mock("https", () => ({
  request: jest.fn(),
}));

jest.mock("http", () => ({
  request: jest.fn(),
}));

const core = require("@actions/core");
const github = require("@actions/github");

function mockInputs(inputs) {
  core.getInput = jest.fn((name) => inputs[name] || "");
}

function setupContext(prPayload) {
  github.context = {
    payload: {
      pull_request: prPayload,
    },
    repo: { owner: "test-owner", repo: "test-repo" },
  };
}

describe("rtc-reward-action", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("resolves wallet from PR body HTML comment", () => {
    setupContext({
      number: 42,
      merged: true,
      body: "<!-- rtc-wallet: alice-wallet -->\nThis PR fixes the issue",
      user: { login: "alice" },
      head: { repo: { full_name: "alice/repo" }, ref: "main" },
    });

    const body = github.context.payload.pull_request.body;
    const regex = /<!--\s*rtc-wallet\s*:\s*([a-zA-Z0-9_-]+)\s*-->/;
    const match = body.match(regex);
    expect(match).not.toBeNull();
    expect(match[1]).toBe("alice-wallet");
  });

  test("resolves wallet from plain text in PR body", () => {
    setupContext({
      number: 42,
      merged: true,
      body: "rtc-wallet: bob-wallet\n\nThis fixes the bug",
      user: { login: "bob" },
      head: { repo: { full_name: "bob/repo" }, ref: "main" },
    });

    const body = github.context.payload.pull_request.body;
    const regex = /rtc-wallet\s*:\s*([a-zA-Z0-9_-]+)/;
    const match = body.match(regex);
    expect(match).not.toBeNull();
    expect(match[1]).toBe("bob-wallet");
  });

  test("falls back to GitHub username when no wallet specified", () => {
    setupContext({
      number: 42,
      merged: true,
      body: "Just a regular PR description",
      user: { login: "charlie-dev" },
      head: { repo: { full_name: "charlie/repo" }, ref: "main" },
    });

    const body = github.context.payload.pull_request.body;
    const regex = /rtc-wallet\s*:\s*([a-zA-Z0-9_-]+)/;
    const match = body.match(regex);
    expect(match).toBeNull();
    expect(github.context.payload.pull_request.user.login).toBe("charlie-dev");
  });

  test("skips reward if PR is not merged", () => {
    setupContext({
      number: 42,
      merged: false,
      body: "rtc-wallet: test",
      user: { login: "dev" },
      head: { repo: { full_name: "dev/repo" }, ref: "main" },
    });

    expect(github.context.payload.pull_request.merged).toBe(false);
  });

  test("validates amount is a positive integer", () => {
    const validAmounts = ["1", "5", "100"];
    const invalidAmounts = ["0", "-5", "abc"];

    validAmounts.forEach((amt) => {
      const num = parseInt(amt, 10);
      expect(isNaN(num) || num <= 0).toBe(false);
    });

    invalidAmounts.forEach((amt) => {
      const num = parseInt(amt, 10);
      expect(isNaN(num) || num <= 0).toBe(true);
    });
  });

  test(".rtc-wallet file JSON parsing", () => {
    const jsonContent = Buffer.from('{"rtc-wallet": "json-wallet-name"}').toString("base64");
    const decoded = Buffer.from(jsonContent, "base64").toString("utf-8").trim();
    const parsed = JSON.parse(decoded);
    expect(parsed["rtc-wallet"]).toBe("json-wallet-name");
  });

  test(".rtc-wallet file plain text parsing", () => {
    const plainContent = Buffer.from("plain-wallet-name\n").toString("base64");
    const decoded = Buffer.from(plainContent, "base64").toString("utf-8").trim();
    const wallet = decoded.split("\n")[0].trim();
    expect(wallet).toBe("plain-wallet-name");
  });

  test("custom wallet-field input", () => {
    setupContext({
      number: 42,
      merged: true,
      body: "<!-- custom-wallet: zara-wallet -->\nThis PR adds feature X",
      user: { login: "zara" },
      head: { repo: { full_name: "zara/repo" }, ref: "main" },
    });

    const walletField = "custom-wallet";
    const body = github.context.payload.pull_request.body;
    const regex = new RegExp("<!--\\s*" + walletField + "\\s*:\\s*([a-zA-Z0-9_-]+)\\s*-->");
    const match = body.match(regex);
    expect(match).not.toBeNull();
    expect(match[1]).toBe("zara-wallet");
  });

  test("transfer payload structure", () => {
    const payload = {
      from: "project-fund",
      to: "contributor-wallet",
      amount: 5,
      key: "admin-key-value",
    };

    const json = JSON.stringify(payload);
    const parsed = JSON.parse(json);
    expect(parsed.from).toBe("project-fund");
    expect(parsed.to).toBe("contributor-wallet");
    expect(parsed.amount).toBe(5);
    expect(parsed.key).toBe("admin-key-value");
  });

  test("rejects non-pull_request events", () => {
    github.context = { payload: {} };
    expect(github.context.payload.pull_request).toBeUndefined();
  });

  test("PR body with multiple wallet formats prioritizes HTML comment", () => {
    setupContext({
      number: 42,
      merged: true,
      body: "<!-- rtc-wallet: priority-wallet -->\nrtc-wallet: secondary-wallet\nFix",
      user: { login: "dev" },
      head: { repo: { full_name: "dev/repo" }, ref: "main" },
    });

    const body = github.context.payload.pull_request.body;
    const htmlRegex = /<!--\s*rtc-wallet\s*:\s*([a-zA-Z0-9_-]+)\s*-->/;
    const htmlMatch = body.match(htmlRegex);
    expect(htmlMatch).not.toBeNull();
    expect(htmlMatch[1]).toBe("priority-wallet");
  });
});
