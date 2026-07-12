const PROTOCOL_VERSION = 1;
const COOPERATION_CHANNEL = "cooperation";

export const CooperationEvent = Object.freeze({
	NavigationInstruction: "instruction.navigate",
	CollectionInstruction: "instruction.collect",
	DeliveryInstruction: "instruction.unload",
	ForbiddenTileInstruction: "constraint.forbid_tile",
	UtilityRuleReplacement: "utility_rule.replace",
	DeliveryTotalMission: "mission.delivery_total",
	DeliveryLoadMission: "mission.load_requirement",
	PauseMission: "mission.pause",
	ContinueMission: "mission.continue",

	RendezvousInvitation: "rendezvous.invitation",
	RendezvousResponse: "rendezvous.response",
	RendezvousConfirmation: "rendezvous.confirmation",
	RendezvousCancellation: "rendezvous.cancellation",

	NavigationInvitation: "navigation.invitation",
	NavigationResponse: "navigation.response",
	NavigationConfirmation: "navigation.confirmation",
	NavigationCancellation: "navigation.cancellation",

	HandoverInvitation: "handover.invitation",
	HandoverResponse: "handover.response",
	HandoverConfirmation: "handover.confirmation",
	HandoverCancellation: "handover.cancellation",

	HandoverAvailability: "handover.availability",
	ContextRequest: "context.request",
	ContextReport: "context.report",
	LocationUpdate: "location.update",
	IntentionUpdate: "intention.update",
	CooperationAssignment: "cooperation.assignment",
});

const KNOWN_COOPERATION_EVENTS = new Set(Object.values(CooperationEvent));

export function createCooperationEnvelope(event, payload) {
	return {
		protocol: PROTOCOL_VERSION,
		channel: COOPERATION_CHANNEL,
		event,
		payload,
	};
}

export function encodeCooperationEvent(envelope) {
	return JSON.stringify(envelope);
}

export function decodeCooperationEvent(rawEnvelope) {
	if (typeof rawEnvelope !== "string") return null;

	try {
		const envelope = JSON.parse(rawEnvelope);
		return isCooperationEnvelope(envelope) ? envelope : null;
	} catch {
		return null;
	}
}

function isCooperationEvent(value) {
	return typeof value === "string" && KNOWN_COOPERATION_EVENTS.has(value);
}

function isCooperationEnvelope(envelope) {
	return isObject(envelope)
		&& envelope.protocol === PROTOCOL_VERSION
		&& envelope.channel === COOPERATION_CHANNEL
		&& isCooperationEvent(envelope.event)
		&& isObject(envelope.payload);
}

function isObject(value) {
	return typeof value === "object" && value !== null;
}
