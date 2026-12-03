// Waits until the artifact service deploy-pages reads lists the Pages artifact.
//
// deploy-pages looks the artifact up once, through the Actions results service (Twirp
// ArtifactService/ListArtifacts), and fails if it isn't listed yet: actions/deploy-pages#451, #458.
// The REST API (/actions/runs/{id}/artifacts) can list it while that service doesn't, so this asks
// the same service, with the same request, and wants a few answers in a row (one "yes" was followed
// by a "no" half a second later on 2026-12-03, run 47085706054).
//
// Runs in actions/github-script: only JavaScript actions get ACTIONS_RUNTIME_TOKEN and ACTIONS_RESULTS_URL.

const NEEDED = 3; // listed this many times in a row
const PAUSE_MS = 2000;
const TIMEOUT_MS = 90000;

/** "Actions.Results:<run backend id>:<job backend id>" from the runtime token's scope, as @actions/artifact does */
function backendIds(token) {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    for (const scope of String(claims.scp || '').split(' ')) {
        const [name, run, job] = scope.split(':');
        if (name === 'Actions.Results' && run && job) return { run, job };
    }
    throw new Error('the runtime token has no Actions.Results scope');
}

/** How many artifacts called `name` the results service lists for this job's run */
async function listed(name, env = process.env) {
    const token = env.ACTIONS_RUNTIME_TOKEN;
    if (!token || !env.ACTIONS_RESULTS_URL) throw new Error('ACTIONS_RUNTIME_TOKEN / ACTIONS_RESULTS_URL missing: run this in actions/github-script');
    const ids = backendIds(token);
    const url = new URL('/twirp/github.actions.results.api.v1.ArtifactService/ListArtifacts', env.ACTIONS_RESULTS_URL).href;
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ workflow_run_backend_id: ids.run, workflow_job_run_backend_id: ids.job }),
        signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`ListArtifacts: HTTP ${res.status}`);
    const { artifacts = [] } = await res.json();
    return artifacts.filter((a) => a.name === name).length;
}

module.exports = async ({ core, name = 'github-pages', needed = NEEDED, pause = PAUSE_MS, timeout = TIMEOUT_MS }) => {
    const until = Date.now() + timeout;
    let streak = 0;
    for (let attempt = 1; ; attempt++) {
        let n = 0;
        try {
            n = await listed(name);
        } catch (error) {
            core.info(`Attempt ${attempt}: ${error.message}`);
        }
        streak = n > 0 ? streak + 1 : 0;
        core.info(`Attempt ${attempt}: "${name}" listed ${n} time(s), ${streak}/${needed} in a row`);
        if (streak >= needed) return true;
        if (Date.now() + pause > until) break;
        await new Promise((resolve) => setTimeout(resolve, pause));
    }
    core.warning(`"${name}" artifact not listed ${needed} times in a row after ${timeout / 1000}s, deploying anyway`);
    return false;
};

module.exports.backendIds = backendIds;
