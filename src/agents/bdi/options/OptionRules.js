import { UtilityTarget } from "../../../utils/contracts/DecisionContracts.js";
import { tileKey } from "../../../utils/Utils.js";

const NEUTRAL_EFFECT = Object.freeze({ multiplier: 1, additive: 0 });

export class OptionRules {
	#policies = new Map();
	#revision = 0;

	upsert(rule) {
		this.#policies.set(rule.id, this.#compile(rule, ++this.#revision));
	}

	format() {
		const policies = [...this.#policies.values()].sort((a, b) => a.revision - b.revision);
		if (policies.length === 0) return "";
		return `Active utility rules:\n${policies.map(policy => `  [${policy.id}] ${policy.description}`).join("\n")}`;
	}

	getCarriedLoadEffect(carriedCount) {
		return this.#latestEffect(UtilityTarget.CarriedLoad, carriedCount);
	}

	getDeliveryLocationEffect(target) {
		return this.#latestEffect(UtilityTarget.DeliveryLocation, tileKey(target));
	}

	getParcelWorthEffect(reward) {
		return this.#latestEffect(UtilityTarget.ParcelWorth, reward);
	}

	#latestEffect(target, value) {
		let selected = null;
		for (const policy of this.#policies.values()) {
			if (policy.target !== target || !policy.accepts(value)) continue;
			if (!selected || policy.revision > selected.revision) selected = policy;
		}
		return selected?.effect ?? NEUTRAL_EFFECT;
	}

	#compile(rule, revision) {
		const effect = Object.freeze({
			multiplier: rule.effect.multiplier ?? 1,
			additive: rule.effect.additive ?? 0,
		});

		if (rule.target === UtilityTarget.DeliveryLocation) {
			const key = tileKey(rule.tile);
			return {
				...rule, revision, effect,
				accepts: candidate => candidate === key,
				description: `DeliveryLocation(${rule.tile.x},${rule.tile.y}) -> ${this.#describeEffect(effect)}`,
			};
		}

		const predicate = rule.predicate ?? {};
		if (rule.target === UtilityTarget.CarriedLoad) {
			return {
				...rule, revision, effect,
				accepts: count => this.#withinRange(count, predicate.min, predicate.max)
					&& (predicate.equals === undefined || count === predicate.equals),
				description: `CarriedLoad(${this.#describeRange(predicate, "equals")}) -> ${this.#describeEffect(effect)}`,
			};
		}

		return {
			...rule, revision, effect,
			accepts: worth => this.#withinRange(
				worth,
				predicate.minimumParcelWorth,
				predicate.maximumParcelWorth,
			),
			description: `ParcelWorth(${this.#describeRange({
				min: predicate.minimumParcelWorth,
				max: predicate.maximumParcelWorth,
			})}) -> ${this.#describeEffect(effect)}`,
		};
	}

	#withinRange(value, minimum, maximum) {
		return (minimum === undefined || value >= minimum)
			&& (maximum === undefined || value <= maximum);
	}

	#describeRange(predicate, exactKey = null) {
		return [
			exactKey && predicate[exactKey] !== undefined ? `equals=${predicate[exactKey]}` : null,
			predicate.min !== undefined ? `min=${predicate.min}` : null,
			predicate.max !== undefined ? `max=${predicate.max}` : null,
		].filter(Boolean).join(",");
	}

	#describeEffect(effect) {
		return `mult=${effect.multiplier} add=${effect.additive}`;
	}
}
