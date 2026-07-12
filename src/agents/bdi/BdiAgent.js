import { Beliefs } from "./beliefs/Beliefs.js";
import { OptionRules } from "./options/OptionRules.js";
import { IntentionSelector } from "./intentions/IntentionSelector.js";
import { Executor } from "./execution/Executor.js";
import { Planner } from "./plan/Planner.js";
import { CooperationChannel } from "../cooperation/CooperationChannel.js";
import { HandoverManager } from "../cooperation/Handover.js";
import { Messages } from "../cooperation/Messages.js";
import { CooperationManager } from "../cooperation/CooperationManager.js";
import { DELIVEROO_EVENT } from "../../utils/contracts/WorldState.js";
import { CooperationEvent } from "../../utils/contracts/CooperationEvents.js";

export class BdiAgent {
	#socket;

	#beliefs;
	#optionRules;
	#intentions;
	#planner;
	#executor;

	#cooperationChannel;
	#messages;
	#cooperationManager;
	#handover;

	#_control;

	constructor(socket, agentId, teammateIds, channelFactory, hooks = {}) {
		this.#socket = socket;

		this.#beliefs = new Beliefs(agentId, teammateIds);
		this.#optionRules = new OptionRules();
		this.#intentions = new IntentionSelector(
			agentId,
			reservation => this.#announceIntention(reservation),
		);
		this.#planner = new Planner(this.#intentions, this.#beliefs);
		this.#cooperationChannel = channelFactory
			? channelFactory(socket, this.#beliefs)
			: new CooperationChannel(socket, this.#beliefs);
		this.#messages = new Messages();

		this.#cooperationManager = new CooperationManager(
			this.#beliefs,
			this.#cooperationChannel,
			this.#messages,
			optionEntry => this.#intentions.addExternalOption(optionEntry),
		);
		this.#handover = new HandoverManager(
			this.#beliefs,
			this.#cooperationManager,
			gamePlan => this.#intentions.setCooperationPlan(gamePlan),
		);

		this.#_control = {
			beliefs: this.#beliefs,
			optionRules: this.#optionRules,
			cooperationManager: this.#cooperationManager,
			messages: this.#messages,
			addExternalOption: optionEntry => this.#intentions.addExternalOption(optionEntry),
			setCooperationPlan: gamePlan => this.#intentions.setCooperationPlan(gamePlan),
			openHandoverWindow: (handoverBonus, validForMilliseconds) => this.#handover.openWindow(handoverBonus, validForMilliseconds),
			closeHandoverWindow: () => this.#handover.closeWindow(),
			startHandover: () => this.#handover.attempt(),
		};

		this.#executor = new Executor(
			this.#socket,
			this.#beliefs,
			this.#intentions,
			this.#planner,
			this.#optionRules,
			() => { void this.#handover.attempt(); },
			hooks.onExecutionFailure,
		);

		this.#cooperationChannel.open({
			beliefs: this.#beliefs,
			optionRules: this.#optionRules,
			addExternalOption: this.#_control.addExternalOption,
			setCooperationPlan: this.#_control.setCooperationPlan,
			openHandoverWindow: this.#_control.openHandoverWindow,
			closeHandoverWindow: this.#_control.closeHandoverWindow,
			messages: this.#messages,
		});

		this.#socket.once(DELIVEROO_EVENT.Controller, (connectionStatus, controllerAgent) => {
			if (connectionStatus === "connected") this.#beliefs.agents.updateOtherAgents([controllerAgent], []);
		});

		this.#socket.on(DELIVEROO_EVENT.Configuration, configuration => {
			this.#beliefs.applyConfiguration(configuration);
			const observationDistance = this.#beliefs.agents.getObservationDistance();
			if (observationDistance !== null) this.#beliefs.map.computeClusterWeights(observationDistance);
		});

		this.#observe();
	}

	control() {
		return this.#_control;
	}

	#observe() {
		this.#socket.on(DELIVEROO_EVENT.Self, self => {
			this.#beliefs.agents.update(self);
		});

		this.#socket.once(DELIVEROO_EVENT.Map, (width, height, mapTiles) => {
			this.#beliefs.map.loadMap(width + 1, height + 1, mapTiles);
			const observationDistance = this.#beliefs.agents.getObservationDistance();
			if (observationDistance !== null) this.#beliefs.map.computeClusterWeights(observationDistance);
		});

		this.#socket.on(DELIVEROO_EVENT.Sensing, async perceptionSnapshot => {
			this.#beliefs.agents.update(perceptionSnapshot.agents, perceptionSnapshot.positions);
			this.#beliefs.parcels.update(perceptionSnapshot.parcels, perceptionSnapshot.positions);
			this.#beliefs.crates.update(perceptionSnapshot.crates, perceptionSnapshot.positions);
			this.#beliefs.map.update(perceptionSnapshot.positions, Date.now());

			this.#refreshIntentions();
			this.#executor.wake();
		});
	}

	#refreshIntentions() {
		this.#intentions.update(this.#beliefs, this.#optionRules);
		this.#executor.startExecution();
	}

	#announceIntention(reservation) {
		if (!this.#cooperationChannel) return;
		void this.#cooperationChannel
			.announce(CooperationEvent.IntentionUpdate, reservation)
			.catch(() => {});
	}
}
