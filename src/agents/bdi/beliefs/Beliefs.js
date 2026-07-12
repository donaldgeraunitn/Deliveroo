import { parseClockInterval } from "../../../utils/Utils.js";
import { Crates } from "./entities/Crates.js";
import { Map } from "./entities/Map.js";
import { Agents } from "./entities/Agents.js";
import { Parcels } from "./entities/Parcels.js";
import { config } from "../../../config.js";
import { EpisodicMemory } from "./EpisodicMemory.js";
import { MissionState } from "./MissionState.js";
import { Reservations } from "./Reservations.js";

export class Beliefs {
	settings = null;

	constructor(agentId, teammateIds) {
		this.episodicMemory = new EpisodicMemory();
		this.agents = new Agents(this.episodicMemory, new Set(teammateIds ?? []));
		this.parcels = new Parcels(this.episodicMemory);
		this.crates = new Crates();
		this.map = new Map(this.crates);
		this.mission = new MissionState();
		this.reservations = new Reservations(agentId);
	}

	applyConfiguration(configData) {
		this.settings = {
			clock: configData.CLOCK,
		};
		this.agents.setSettings({
			movement_duration: configData.GAME.player.movement_duration,
			observation_distance: configData.GAME.player.observation_distance,
		});
		this.parcels.setSettings({
			parcel_spawn_interval: parseClockInterval(configData.GAME.parcels.generation_event),
			reward_decay_interval: parseClockInterval(configData.GAME.parcels.decaying_event),
			reward_avg: configData.GAME.parcels.reward_avg,
		});
	}
}
