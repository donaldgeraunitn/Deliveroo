import { tileKey } from "../../../../utils/Utils.js";
import { config } from "../../../../config.js";

export class Wait {
	static measure(option, selfDistances, carriedValue, currentHoldTarget) {
		const targetKey = tileKey(option.target);
		const distance = selfDistances.get(targetKey);
		if (distance === undefined) return 0;
		if (distance === 0) return Infinity;

		const stickiness = currentHoldTarget !== undefined && targetKey === tileKey(currentHoldTarget)
			? 1 + config.cooperation.holdStickinessMargin
			: 1;

		return ((option.reward + carriedValue) / distance) * stickiness;
	}
}
