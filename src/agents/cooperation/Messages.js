import { CooperationEvent } from "../../utils/contracts/CooperationEvents.js";

const APPROVAL_RESPONSE_EVENTS = new Set([
	CooperationEvent.RendezvousResponse,
	CooperationEvent.NavigationResponse,
	CooperationEvent.HandoverResponse,
]);

export function createAgreementId(prefix) {
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function readAgreementId(payload) {
	return typeof payload?.agreementId === "string" ? payload.agreementId : "";
}

function isApprovalResponse(message) {
	return APPROVAL_RESPONSE_EVENTS.has(message.event);
}

export class Messages {
	#contextReports = new Map();
	#approvalResponses = new Map();

	remember(senderId, message) {
		const receivedAt = Date.now();

		if (message.event === CooperationEvent.ContextReport) {
			this.#contextReports.set(senderId, {
				report: message.payload,
				receivedAt,
			});
			return;
		}

		if (!isApprovalResponse(message)) return;

		const agreementId = readAgreementId(message.payload);
		const approved = message.payload?.approved;
		if (agreementId === "" || typeof approved !== "boolean") return;

		this.#approvalResponses.set(senderId, {
			agreementId,
			approved,
			receivedAt,
		});
	}

	reportsAfter(timestamp) {
		const recentReports = new Map();

		for (const [agentId, { report, receivedAt }] of this.#contextReports) {
			if (receivedAt >= timestamp) recentReports.set(agentId, report);
		}

		return recentReports;
	}

	hasUnanimousApproval(participants, agreementId, requestedAt) {
		return participants.every(agentId => {
			const response = this.#approvalResponses.get(agentId);
			return response?.agreementId === agreementId && response.approved && response.receivedAt >= requestedAt;
		});
	}
}
