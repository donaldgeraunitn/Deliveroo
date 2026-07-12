import { BdiAgent } from "../bdi/BdiAgent.js";
import { Messages } from "../cooperation/Messages.js";
import { Feedback } from "../cooperation/Feedback.js";
import { Assignments } from "../cooperation/Assignments.js";
import { CooperationChannel } from "../cooperation/CooperationChannel.js";
import { CooperationLoop } from "./CooperationLoop.js";
import { LlmClient } from "./LlmClient.js";
import { reportLanguageModelIssue } from "./LlmDiagnostics.js";

export class LlmAgent {
	#bdi;
	#client;
	#loop;
	#missionNote = "";

	constructor(socket, agentId, teammateIds) {
		let cooperationChannel;
		this.#bdi = new BdiAgent(socket, agentId, teammateIds, (activeSocket, beliefs) => {
			cooperationChannel = new CooperationChannel(activeSocket, beliefs);
			return cooperationChannel;
		}, {
			onExecutionFailure: (failure, beliefs) => {
				this.#client
					?.rememberTaskFailure(failure, beliefs)
					.catch(error => reportLanguageModelIssue("LLM reflection skipped", error));
			},
		});

		const control = this.#bdi.control();
		const cooperationManager = control.cooperationManager;
		const assignments = new Assignments(
			control.beliefs,
			cooperationChannel,
			control.setCooperationPlan,
			control.openHandoverWindow,
			control.closeHandoverWindow,
		);

		this.#client = new LlmClient({
			addExternalOption: control.addExternalOption,
			setCooperationPlan: control.setCooperationPlan,
			cooperationChannel,
			optionRules: control.optionRules,
			requestRendezvousApproval: rawArgs => cooperationManager.requestRendezvousApproval(rawArgs),
			requestNavigationApproval: (targetAgentId, rawArgs) => cooperationManager.requestNavigationApproval(targetAgentId, rawArgs),
			openHandoverWindow: control.openHandoverWindow,
			startHandover: control.startHandover,
		});

		this.#loop = new CooperationLoop({
			beliefs: control.beliefs,
			cooperationChannel,
			client: this.#client,
			messages: control.messages ?? new Messages(),
			assignments,
			feedback: new Feedback(),
			getMissionNote: () => this.#missionNote,
		});
		this.#loop.start();

		cooperationChannel.onMission((senderId, senderName, content) => {
			if (!this.#isValidMission(senderId, senderName, content)) return;
			this.#missionNote = content;
			void this.#loop.runReview({ force: true });
			this.#client
				.processMessage(senderId, senderName, content, control.beliefs)
				.catch(error => reportLanguageModelIssue("Mission LLM skipped", error));
		});
	}

	#isValidMission(senderId, senderName, content) {
		if (content.trim() === "") return false;

		const expectedName = process.env.MISSION_EMITTER_NAME;
		const expectedId = process.env.MISSION_EMITTER_ID;

		if (!expectedName && !expectedId) return true;

		return (expectedName && senderName === expectedName) || (expectedId && senderId === expectedId);
	}
}
