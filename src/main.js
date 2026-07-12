import { BdiAgent } from "./agents/bdi/BdiAgent.js";
import { LlmAgent } from "./agents/llm/LlmAgent.js";
import { connectToDeliverooServer } from "./utils/Utils.js";

const AGENT_PROFILES = Object.freeze({
	bdi: { Agent: BdiAgent, tokenName: "BDI_TOKEN", idName: "BDI_ID", peerIdName: "LLM_ID" },
	llm: { Agent: LlmAgent, tokenName: "LLM_TOKEN", idName: "LLM_ID", peerIdName: "BDI_ID" },
});

const RUN_MODES = Object.freeze({
	bdi: ["bdi"],
	llm: ["llm"],
	both: ["llm", "bdi"],
});

async function launchAgents(environment = process.env, connect = connectToDeliverooServer) {
	const selectedProfiles = RUN_MODES[environment.MODE ?? "bdi"];
	if (!selectedProfiles) throw new Error(`Unsupported MODE: ${environment.MODE}`);

	const sockets = await Promise.all(selectedProfiles.map(name =>
		connect(environment[AGENT_PROFILES[name].tokenName])));

	return selectedProfiles.map((name, index) => {
		const profile = AGENT_PROFILES[name];
		const peerId = environment[profile.peerIdName];
		return new profile.Agent(
			sockets[index],
			environment[profile.idName] ?? name,
			peerId ? [peerId] : [],
		);
	});
}

launchAgents().catch(error => {
	console.error("Agent startup failed:", error);
	process.exit(1);
});
