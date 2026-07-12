import { gridDistance, tileKey } from "../../../../utils/Utils.js";
import { calculateLossPerMovement, findNearestDeliveryDistance, hasOpponentPickupAdvantage } from "./UtilityContext.js";

export class Pickup {
	static measure(option, beliefs, selfDistances, opponentDistances, optionRules, carriedValue, carriedCount, zone = null) {
		const targetParcel = beliefs.parcels.getAvailableParcels().find(
			p => p.lastPosition !== null &&
				p.lastPosition.x === option.target.x &&
				p.lastPosition.y === option.target.y
		);
		if (!targetParcel) return 0;

		const parcelKey = tileKey(option.target);
		const pickupDistance = selfDistances.get(parcelKey);
		if (pickupDistance === undefined) return 0;

		if (hasOpponentPickupAdvantage(opponentDistances, parcelKey, pickupDistance)) return 0;

		const nearestDeliveryDistance = findNearestDeliveryDistance(option.target, beliefs);
		if (!Number.isFinite(nearestDeliveryDistance)) return 0;

		const parcelRule = optionRules.getParcelWorthEffect(targetParcel.reward);
		const parcelValue = targetParcel.reward * parcelRule.multiplier + parcelRule.additive;
		const confidence = beliefs.parcels.getConfidence(targetParcel.id) ?? 1;
		const trustedParcelValue = parcelValue * confidence;

		const carriedLoadCount = carriedCount + 1;
		const carriedLoadRule = optionRules.getCarriedLoadEffect(carriedLoadCount);
		const carriedLoadValue = (trustedParcelValue + carriedValue) * carriedLoadRule.multiplier + carriedLoadRule.additive;

		const lossPerMovement = calculateLossPerMovement(beliefs);
		const routeCost = (pickupDistance + nearestDeliveryDistance) * lossPerMovement * carriedLoadCount;
		const pickupValue = carriedLoadValue - routeCost;
		if (pickupValue <= 0) return 0;

		let zoneFactor = 1;
		if (zone) {
			const distFromCenter = gridDistance(option.target, zone.center);
			const excess = Math.max(0, distFromCenter - zone.maxDistance);
			zoneFactor = 1 / (1 + excess);
		}

		const proximityFactor = 1 / (pickupDistance + 1);
		return zoneFactor * proximityFactor * pickupValue;
	}
}
