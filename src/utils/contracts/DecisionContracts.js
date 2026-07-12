export const CooperationPlan = Object.freeze({
	SourceChain: "source_chain",
	ParcelHandover: "parcel_handover",
});

export const CooperationRole = Object.freeze({
	SourcePicker: "source_picker",
	DeliveryRunner: "delivery_runner",
	HandoverSender: "handover_sender",
	HandoverReceiver: "handover_receiver",
});

export const COOPERATION_PLAN_ROLES = Object.freeze({
	[CooperationPlan.SourceChain]: [CooperationRole.SourcePicker, CooperationRole.DeliveryRunner],
	[CooperationPlan.ParcelHandover]: [CooperationRole.HandoverSender, CooperationRole.HandoverReceiver],
});

export const UtilityTarget = Object.freeze({
	CarriedLoad: "carried_load",
	DeliveryLocation: "delivery_location",
	ParcelWorth: "parcel_worth",
});
