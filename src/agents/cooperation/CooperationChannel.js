import { applyCooperationDirective } from "../../utils/contracts/CooperationDirectives.js";
import {
	CooperationEvent,
	createCooperationEnvelope,
	decodeCooperationEvent,
	encodeCooperationEvent,
} from "../../utils/contracts/CooperationEvents.js";
import {
	shouldApproveHandover,
	shouldApproveNavigation,
	shouldApproveRendezvous,
} from "../bdi/options/utility/CooperationUtility.js";
import { config } from "../../config.js";
import { DELIVEROO_EVENT } from "../../utils/contracts/WorldState.js";
import { readAgreementId } from "./Messages.js";

const STORED_EVENT_TYPES = new Set([
	CooperationEvent.ContextReport,
	CooperationEvent.RendezvousResponse,
	CooperationEvent.NavigationResponse,
	CooperationEvent.HandoverResponse,
]);

const INVITATION_HANDLERS = new Map([
	[CooperationEvent.RendezvousInvitation, {
		response: CooperationEvent.RendezvousResponse,
		assess: shouldApproveRendezvous,
		label: "rendezvous invitation",
	}],
	[CooperationEvent.NavigationInvitation, {
		response: CooperationEvent.NavigationResponse,
		assess: shouldApproveNavigation,
		label: "navigation invitation",
	}],
	[CooperationEvent.HandoverInvitation, {
		response: CooperationEvent.HandoverResponse,
		assess: shouldApproveHandover,
		label: "handover invitation",
	}],
]);

function readPosition(payload) {
	const position = payload?.position;
	return typeof position?.x === "number" && typeof position?.y === "number"
		? { x: position.x, y: position.y }
		: null;
}

function normalizeListenerOptions(options) {
	return {
		beliefs: options.beliefs,
		optionRules: options.optionRules,
		messages: options.messages,
		addOption: options.addExternalOption,
		setCooperationPlan: options.setCooperationPlan,
		openHandoverWindow: options.openHandoverWindow,
		closeHandoverWindow: options.closeHandoverWindow,
	};
}

export class CooperationChannel {
	#socket;
	#beliefs;
	#textHandler = null;

	constructor(socket, beliefs) {
		this.#socket = socket;
		this.#beliefs = beliefs;
	}

	async deliver(agentId, event, payload) {
		await this.#socket.emitSay(agentId, this.#encode(event, payload));
	}

	async announce(event, payload) {
		const teammates = this.#beliefs.agents.getTeammateIds();
		if (teammates.size === 0) return;

		const message = this.#encode(event, payload);
		for (const teammateId of teammates) {
			await this.#socket.emitSay(teammateId, message);
		}
	}

	async whisper(agentId, text) {
		await this.#socket.emitSay(agentId, text);
	}

	open(options) {
		const listeners = normalizeListenerOptions(options);

		this.#socket.on(DELIVEROO_EVENT.Message, async (senderId, senderName, content) => {
			await this.#receive(senderId, senderName, content, listeners);
		});

		setInterval(() => {
			const position = this.#beliefs.agents.getCurrentPosition();
			if (!position) return;

			void this.announce(CooperationEvent.LocationUpdate, {
				position,
				reservation: this.#beliefs.reservations.getLocalPayload(),
			}).catch(error => {
				if (!this.#isDisconnected(error)) console.error("Location update failed:", error);
			});
		}, config.cooperation.positionBroadcastIntervalMilliseconds);
	}

	async #receive(senderId, senderName, content, listeners) {
		const envelope = decodeCooperationEvent(content);
		if (!envelope) {
			if (typeof content === "string" && content.trim() !== "") {
				this.handleTextMessage(senderId, senderName, content);
			}
			return;
		}

		if (!listeners.beliefs.agents.getTeammateIds().has(senderId)) {
			return;
		}

		if (envelope.event === CooperationEvent.LocationUpdate) {
			const position = readPosition(envelope.payload);
			listeners.beliefs.agents.updateOtherAgents([{
				id: senderId,
				name: senderName,
				x: position?.x,
				y: position?.y,
			}], []);
			listeners.beliefs.reservations.rememberTeammate(senderId, envelope.payload?.reservation);
			return;
		}

		if (envelope.event === CooperationEvent.IntentionUpdate) {
			listeners.beliefs.reservations.rememberTeammate(senderId, envelope.payload);
			return;
		}

		if (STORED_EVENT_TYPES.has(envelope.event)) {
			listeners.messages.remember(senderId, envelope);
			if (envelope.event === CooperationEvent.ContextReport) {
				listeners.beliefs.episodicMemory.rememberTeammateExploredZones(
					senderId,
					envelope.payload?.exploredSpawnTiles,
				);
			}
			return;
		}

		if (envelope.event === CooperationEvent.ContextRequest) {
			await this.#shareContextReport(senderId, listeners.beliefs);
			return;
		}

		const invitationHandler = INVITATION_HANDLERS.get(envelope.event);
		if (invitationHandler) {
			await this.#answerInvitation(senderId, senderName, envelope.payload, listeners, invitationHandler);
			return;
		}

		this.#applyInstruction(senderId, envelope, listeners);
	}

	async #shareContextReport(receiverId, beliefs) {
		const me = beliefs.agents.getCurrentMe();
		const position = beliefs.agents.getCurrentPosition();
		await this.deliver(receiverId, CooperationEvent.ContextReport, {
			agentScore: me?.score ?? 0,
			carriedParcelCount: me ? beliefs.parcels.getCarriedByAgent(me.id).length : 0,
			position,
			opponents: beliefs.agents.getCurrentOpponents().map(opponent => opponent.lastPosition).filter(Boolean),
			exploredSpawnTiles: beliefs.map.getRecentlyExploredSpawnTiles(
				config.beliefs.episodicMemory.exploredSpawnMemoryDurationMilliseconds,
			).slice(0, config.beliefs.episodicMemory.reportExploredSpawnLimit),
		});
	}

	async #answerInvitation(senderId, senderName, payload, listeners, invitationHandler) {
		const approved = invitationHandler.assess(listeners.beliefs, listeners.optionRules, payload);
		const agreementId = readAgreementId(payload);
		await this.deliver(senderId, invitationHandler.response, { agreementId, approved });
	}

	#applyInstruction(senderId, envelope, listeners) {
		const result = applyCooperationDirective(envelope.event, envelope.payload, {
			beliefs: listeners.beliefs,
			optionRules: listeners.optionRules,
			addExternalOption: listeners.addOption,
			setCooperationPlan: listeners.setCooperationPlan,
			sourceId: senderId,
			openHandoverWindow: listeners.openHandoverWindow,
			closeHandoverWindow: listeners.closeHandoverWindow,
		});

		if ("error" in result) console.warn(`Cooperation directive failed (${envelope.event}):`, result.error);
	}

	#encode(event, payload) {
		return encodeCooperationEvent(createCooperationEnvelope(event, payload));
	}

	#isDisconnected(error) {
		return error instanceof Error && error.message.toLowerCase().includes("socket has been disconnected");
	}

	onMission(handler) {
		this.#textHandler = handler;
	}

	handleTextMessage(senderId, senderName, content) {
		this.#textHandler?.(senderId, senderName, content);
	}
}
