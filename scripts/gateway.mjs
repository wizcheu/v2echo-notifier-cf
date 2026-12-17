// Subscription operations run only in the local CLI. Never give the Worker a billing token.
const FREE_PLAN = "TEAMS_FREE";
const PAGE_SIZE = 50;

function subscriptionState(cf) {
  let pending = false;
  for (let page = 1; ; page++) {
    const rows = cf(["accounts", "subscriptions", "get", "--page", String(page), "--per-page", String(PAGE_SIZE)]);
    if (!Array.isArray(rows)) return "unknown";
    for (const row of rows) {
      const id = String(row?.rate_plan?.id ?? "").toUpperCase();
      if (!id) return "unknown";
      if (!id.startsWith("TEAMS_")) continue;
      if (["TEAMS_FREE", "TEAMS_STANDARD", "TEAMS_ENT"].includes(id) &&
          /^(paid|active|trial)$/i.test(row.state)) return "active";
      // An unfamiliar or transitioning plan must never lead to a second signup.
      pending = true;
    }
    if (rows.length < PAGE_SIZE) return pending ? "unknown" : "none";
  }
}

function verifiedFreePlan(plan) {
  const users = plan?.components?.[0];
  const tier = users?.tiers?.[0];
  return plan?.id === FREE_PLAN && plan.currency === "USD" &&
    Array.isArray(plan.components) && plan.components.length === 1 &&
    users?.name === "users" && users.defaultQuantity === 50 &&
    Array.isArray(users.tiers) && users.tiers.length === 1 &&
    tier?.lowerThreshold === 1 && tier.upperThreshold === 50 && tier.price === 0;
}

export function gatewayOption(args) {
  if (args.includes("--skip-gateway") && args.includes("--gateway"))
    throw new Error("--gateway 与 --skip-gateway 不能同时使用。");
  if (args.includes("--skip-gateway")) return false;
  if (args.includes("--gateway")) return true;
  return undefined;
}

/** true/false are saved only after deployment. Undefined leaves the choice open. */
export async function chooseGateway(config, args, { cf, ask, log = console.log, login }) {
  const requested = gatewayOption(args);
  if (requested === false) return false;
  if (requested === undefined && config.gateway !== undefined) return config.gateway;

  let submitted = false;
  let state = subscriptionState(cf);
  if (state === "active") {
    log("已检测到 Zero Trust 订阅，将绑定 Gateway。已启用的自定义代理优先。");
    return true;
  }
  if (!ask) {
    if (requested) throw new Error("请在交互式终端确认 Zero Trust 免费版或使用 --skip-gateway。");
    log("未确认 Zero Trust 订阅。非交互模式不会开通套餐。");
    return undefined;
  }

  log("\nCloudflare Gateway · " + config.workerName + " · 账号 " + config.accountId);
  log("未启用自定义代理时，V2EX 请求可通过 Gateway 发出，减少直连出现 403 的情况。");
  while (state !== "active") {
    if (submitted) {
      log("尚未确认开通结果。请核对订阅、邮箱、支付方式和账单权限，脚本不会重复提交。");
    } else if (state === "unknown") {
      log("无法确认订阅状态，请检查账号、网络和账单读取权限。");
    } else if (!verifiedFreePlan(cf(["billing", "rate-plans", "get", "teams_free"]))) {
      log("无法确认免费套餐价格，已停止自动开通。");
    } else {
      log("Zero Trust Free（TEAMS_FREE）每月 0 USD，最多 50 个用户，按月续订。Workers VPC 在公测期间免费。");
      log("需验证邮箱并已保存支付方式。其他计量服务超额可能收费，本次仅申请免费套餐。");
      const answer = await ask("授权为此账号开通 Zero Trust 免费版并绑定 Gateway？按回车跳过 [y/N] ");
      if (!/^(y|yes)$/i.test(answer.trim())) return false;
      // A timeout can mean the subscription was created. Only read back after this point.
      submitted = true;
      cf(["accounts", "subscriptions", "create", "--rate-plan-id", FREE_PLAN, "--frequency", "monthly"]);
      state = subscriptionState(cf);
      continue;
    }

    log("在 Cloudflare 控制台核对账号，进入 Zero Trust，选择 Free 并确认条款。");
    log("https://dash.cloudflare.com/" + config.accountId + "/one");
    const choice = (await ask("回车重新检查" + (login ? "，L 重新授权 CLI" : "") + "，S 跳过，Q 取消部署  ")).trim().toLowerCase();
    if (choice === "s") return false;
    if (choice === "q") throw new Error("已取消部署。");
    if (choice === "l" && login) await login();
    else if (choice !== "" && choice !== "r") continue;
    state = subscriptionState(cf);
  }
  return true;
}
