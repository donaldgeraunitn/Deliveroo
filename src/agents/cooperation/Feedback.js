import { config } from "../../config.js";
import { CooperationPlan } from "../../utils/contracts/DecisionContracts.js";

export class Feedback {
	#recentResults = new Map([...Object.values(CooperationPlan), "NONE"].map(plan => [plan, []]));
	#currentPlan = null;
	#lastCombinedScore = null;

	rememberPlan(plan) {
		this.#currentPlan = plan;
	}

	observeScore(reports, beliefs) {
		const me = beliefs.agents.getCurrentMe();
		const myScore = me?.score ?? 0;
		const partnerScore = [...reports.values()].reduce((total, report) => total + report.agentScore, 0);
		const combinedScore = myScore + partnerScore;

		if (this.#lastCombinedScore !== null && this.#currentPlan !== null) {
			const gains = this.#recentResults.get(this.#currentPlan);
			gains.push(combinedScore - this.#lastCombinedScore);
			if (gains.length > config.cooperation.feedbackSampleLimit) gains.shift();
		}

		this.#lastCombinedScore = combinedScore;
	}

	describe() {
		const lines = [];

		for (const plan of [...Object.values(CooperationPlan), "NONE"]) {
			const gains = this.#recentResults.get(plan);
			if (gains.length === 0) {
				lines.push(`${plan}: no data yet`);
				continue;
			}

			const average = gains.reduce((sum, gain) => sum + gain, 0) / gains.length;
			const latest = gains[gains.length - 1];
			const signed = value => value >= 0 ? `+${value.toFixed(1)}` : value.toFixed(1);
			lines.push(`${plan}: average ${signed(average)} per review (${gains.length} samples, latest ${signed(latest)})`);
		}

		lines.push(`Current: ${this.#currentPlan ?? "none"}`);
		return lines.join("\n");
	}
}
