import requestOnlinePlan from "@unitn-asa/pddl-client/src/PddlOnlineSolver.js";

async function requestPlannerService(domain, problem) {
	try {
		const plan = await requestOnlinePlan(domain, problem);
		return plan ?? [];
	}
	catch (error) {
		console.error("PDDL solver failed:", error);
		return [];
	}
}

export function createPlanSolver() {
	console.log("PDDL online solver enabled");
	return (domain, problem) => requestPlannerService(domain, problem);
}
