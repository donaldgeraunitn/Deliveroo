import { config } from "../../../config.js";

export class Executor {
	#socket;
	#beliefs;
	#intentions;
	#planner;
	#optionRules;
	#onPickup;
	#onFailure;

	#running = false;
	#wakeSignal = null;

	constructor(socket, beliefs, intentions, planner, optionRules, onPickup, onFailure) {
		this.#socket = socket;
		this.#beliefs = beliefs;
		this.#intentions = intentions;
		this.#planner = planner;
		this.#optionRules = optionRules;
		this.#onPickup = onPickup;
		this.#onFailure = onFailure;
	}

	async action() {
		try {
			const me = this.#beliefs.agents.getCurrentMe();
			if (!me?.lastPosition) return false;
			if (this.#beliefs.mission.isWaitingForRelease()) {
				return false;
			}
			const position = me.lastPosition;

			const plan = await this.#planner.plan();
			if (!plan) {
				this.#intentions.update(this.#beliefs, this.#optionRules);
				return false;
			}

			const step = this.#planner.nextStep(position);

			if (step === "wait") {
				return false;
			}
			if (step === null) {
				return false;
			}

			let success;

			if (step.kind === "pickup") {
				success = await this.#performPickup(position, me.id);
			}
			else if (step.kind === "putdown") {
				success = await this.#performPutdown(me.id, position);
			}
			else if (step.kind === "move" || step.kind === "push") {
				success = await this.#performMove(step.direction);
			}
			else {
				success = false;
			}

			if (success) {
				if (step.kind === "pickup") this.#onPickup?.();
				this.#planner.advance();
				this.#intentions.update(this.#beliefs, this.#optionRules);
				await this.#planner.plan();
			}
			else {
				this.#rememberExecutionFailure(plan.target, step, "step failed");
				this.#planner.invalidate();
			}

			return plan !== null;
		}
		catch (error) {
			if (this.#isSocketTimeout(error)) {
				this.#planner.invalidate();
				return false;
			}

			if (!this.#isSocketDisconnected(error)) throw error;

			this.#running = false;
			return false;
		}
	}

	wake() {
		this.#wakeSignal?.();
		this.#wakeSignal = null;
	}

	async startExecution() {
		if (this.#running) return;
		this.#running = true;

		try {
			while (this.#running) {
				const shouldContinue = await this.action();
				if (!this.#running) break;

				if (!shouldContinue) {
					const tickMilliseconds = this.#beliefs.settings?.clock ?? config.execution.defaultClockDelayMilliseconds;

					await Promise.race([
						new Promise(resolve => setTimeout(resolve, tickMilliseconds)),
						new Promise(resolve => { this.#wakeSignal = resolve; }),
					]);

					this.#wakeSignal = null;
				}
			}
		}
		catch (error) {
			console.error("Execution error:", error);
		}
		finally {
			this.#running = false;
		}
	}

	async #performPickup(position, agentId) {
		const ack = await this.#socket.emitPickup();
		if (ack === null) return false;

		for (const { id } of ack) {
			if (!id) continue;

			const existing = this.#beliefs.parcels.getCurrentParcels().find(p => p.id === id);
			const parcel = existing
				? { ...existing, lastPosition: position, carriedBy: agentId }
				: { id, lastPosition: position, carriedBy: agentId, reward: 1 };

			this.#beliefs.parcels.markPickup(parcel);
		}

		return true;
	}

	async #performPutdown(agentId, position) {
		const carriedParcels = this.#beliefs.parcels.getCarriedByAgent(agentId);
		if (carriedParcels.length === 0) return true;

		const ack = await this.#socket.emitPutdown();
		if (ack.length === 0) return false;

		if (this.#isDeliveryTile(position)) {
			this.#beliefs.mission.recordDelivered(carriedParcels.length);
			this.#beliefs.parcels.cleanDeliveredParcels(carriedParcels);
		} else {
			this.#beliefs.parcels.markPutdown(carriedParcels, position);
		}

		return true;
	}

	#isDeliveryTile(position) {
		return this.#beliefs.map.getDeliveryTiles().some(tile => tile.x === position.x && tile.y === position.y);
	}

	#rememberExecutionFailure(option, step, reason) {
		if (!option?.target) return;

		const failure = {
			optionType: option.type,
			target: option.target,
			stepKind: step?.kind ?? "unknown",
			reason,
			source: option.sourceId ?? "executor",
		};
		this.#beliefs.episodicMemory.rememberFailedTarget(failure);
		this.#onFailure?.(failure, this.#beliefs);
	}

	async #performMove(direction) {
		const result = await this.#socket.emitMove(direction);
		if (result === false) return false;

		this.#beliefs.agents.updateMyPosition(result);
		return true;
	}

	#isSocketDisconnected(error) {
		return error instanceof Error && error.message.toLowerCase().includes("socket has been disconnected");
	}

	#isSocketTimeout(error) {
		return error instanceof Error && error.message.toLowerCase().includes("operation has timed out");
	}
}
