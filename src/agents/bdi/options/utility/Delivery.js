import { tileKey } from "../../../../utils/Utils.js";
import { calculateLossPerMovement } from "./UtilityContext.js";

export class Delivery {
	static measure(option, beliefs, selfDistances, optionRules, carriedValue, carriedCount) {
		if (carriedCount === 0) return 0;

		const deliveryDistance = selfDistances.get(tileKey(option.target));
		if (deliveryDistance === undefined) return 0;

		const carriedLoadRule = optionRules.getCarriedLoadEffect(carriedCount);
		const deliveryTileRule = optionRules.getDeliveryLocationEffect(option.target);

		const carriedLoadValue = carriedValue * carriedLoadRule.multiplier * deliveryTileRule.multiplier
			+ carriedLoadRule.additive + deliveryTileRule.additive
			+ (option.bonus ?? 0);
		if (carriedLoadValue <= 0) return 0;

		const lossPerMovement = calculateLossPerMovement(beliefs);
		const routeCost = deliveryDistance * lossPerMovement * carriedCount;
		const deliveryValue = carriedLoadValue - routeCost;
		if (deliveryValue <= 0) return 0;

		const proximityFactor = 1 / (deliveryDistance + 1);
		return proximityFactor * deliveryValue;
	}
}
