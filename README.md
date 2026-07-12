# Deliveroo Autonomous Agents

Autonomous agents for the Deliveroo.js environment, combining a reactive BDI
core with optional LLM mission handling and explicit multi-agent cooperation.

The BDI layer owns perception, utility-based deliberation, planning, and
execution. The LLM layer wraps the same BDI agent and translates natural-language
missions into validated goals, constraints, utility rules, and cooperation
requests. Agents can also exchange intentions and short route reservations to
reduce duplicated work and movement conflicts.

## Main Capabilities

- BDI belief revision for agents, parcels, crates, map state, missions, and
  teammate reservations.
- Utility-based selection of parcel collection, delivery, exploration,
  navigation, and waiting options.
- Configurable A* or PDDL planning.
- Direction-aware navigation, temporary obstacles, hard avoid-tile missions,
  collision recovery, and crate pushing through PDDL.
- Shared episodic memory for recent parcels, opponents, explored spawn tiles,
  failed targets, and teammate exploration reports.
- LLM-generated reflections after meaningful tool, task, or cooperation
  failures.
- Structured mission tools for pickup, delivery, load requirements, delivery
  totals, navigation, utility tuning, pause/resume control, rendezvous, and
  parcel handover.
- Dynamic spatial responsibility, duplicate-target prevention, route conflict
  costs, `source_chain`, and `parcel_handover` cooperation plans.

## Requirements
- Node.js 22 or higher
- npm (Node Package Manager)
- Access to a Deliveroo.js server
- An OpenAI-compatible endpoint for LLM modes
- Network access to the online PDDL solver when PDDL mode is selected

## Installation

Clone the repository and install its dependencies:

```bash
git clone https://github.com/donaldgeraunitn/Deliveroo.git
cd Deliveroo
npm install
```

Create a `.env` file in the project root.:

```env
# Deliveroo.js server
HOST=https://your-deliveroo-server.example

# Agent tokens
BDI_TOKEN=your-bdi-token
LLM_TOKEN=your-llm-token

# Agent IDs used to recognize teammates in `both` mode
BDI_ID=your-bdi-agent-id
LLM_ID=your-llm-agent-id

# OpenAI-compatible LLM endpoint
LLM_BASE_URL=https://your-llm-endpoint.example/v1
LLM_API_KEY=your-api-key

# Optional mission-sender restriction
MISSION_EMITTER_NAME=
MISSION_EMITTER_ID=
```

`BDI_ID` and `LLM_ID` are agent identifiers, not access tokens. They are used
in `both` mode so the agents recognize each other as teammates. If neither
mission-emitter variable is set, the LLM agent accepts any non-empty plain-text
message as a mission.

## Running the Agents

| Command | Mode | Process |
| --- | --- | --- |
| `npm run dev:bdi` | `bdi` | One autonomous BDI agent using `BDI_TOKEN` |
| `npm run dev:llm` | `llm` | One LLM-enabled BDI agent using `LLM_TOKEN` |
| `npm run dev:both` | `both` | One LLM-enabled agent and one BDI teammate |
| `npm run start:bdi` | `bdi` | BDI startup with debug environment cleared |
| `npm run start:llm` | `llm` | LLM startup with debug environment cleared |
| `npm run start:both` | `both` | Dual-agent startup with debug environment cleared |

The terminal output is intentionally concise. A BDI agent may be moving and
acting after `Connected to server!` without printing every intention or action.
Do not start multiple processes with the same token.

## Architecture

### BDI Agent

`BdiAgent` receives server events and updates the shared `Beliefs` aggregate.
On each sensing update, the agent:

1. revises beliefs about agents, parcels, crates, and explored map tiles;
2. generates autonomous and externally injected options;
3. ranks options by priority and utility;
4. selects the highest-ranked intention;
5. builds or reuses a valid plan;
6. executes one movement, pickup, putdown, or push step;
7. reconsiders the intention after the resulting state change.

Collection utility accounts for parcel reward, observation confidence, current
carried value, path distance, expected reward decay, opponent advantage,
failed-target memory, and teammate reservations. Delivery and spawn exploration
use the same belief-derived distance, reward, safety, and cooperation context.

### Planning

The active planner is selected in `src/config.js`:

```js
planning: {
  mode: "pathfinder", // "pathfinder" or "pddl"
}
```

`pathfinder` uses A* over the current walkability graph. Its movement cost also
accounts for short teammate route reservations. It handles occupied steps by
waiting, attempting a limited detour, temporarily blocking a tile, and
replanning when appropriate.

`pddl` generates a STRIPS problem from the current map and beliefs, sends it to
the online solver supplied by `@unitn-asa/pddl-client`, and converts the result
into the same internal execution steps. The PDDL domain supports directional
movement, parcel pickup and delivery, and crate pushing. The two planning modes
are alternatives; there is no automatic PDDL-to-A* fallback.

### LLM Agent

`LlmAgent` wraps a complete `BdiAgent`. It does not move the agent directly.
`LlmClient` converts a mission into validated tool calls, and those calls update
BDI goals, mission state, utility rules, or cooperation state.

Mission prompts contain a compact BDI snapshot, episodic memory, active utility
rules, and bounded reflections. Invalid calls do not stop the BDI loop. LLM
connection errors are summarized and rate-limited by `LlmDiagnostics`, while
the underlying BDI behavior continues running.

Available tools include:

| Area | Tools |
| --- | --- |
| Navigation and parcels | `navigate_to`, `pickup_at`, `deliver_at`, `avoid_tile` |
| Delivery missions | `set_delivery_goal`, `set_delivery_load` |
| Mission control | `hold_mission`, `release_mission` |
| Utility rules | `tune_option_utility` |
| Cooperation | `arrange_meeting`, `assign_navigation`, `assign_role`, `start_handover` |
| Responses | `reply`, `calculate` |

Objectives with zero or negative mission reward are rejected instead of being
added to the BDI option set.

### Episodic Memory and Reflection

Immediate beliefs represent the latest known world state. `EpisodicMemory`
keeps bounded recent history that can influence both BDI scoring and LLM
reasoning. It stores recent parcel sightings, opponent movement history, failed
targets, and teammate-reported exploration, while map sensing timestamps provide
recent spawn exploration context.

Failed targets reduce utility temporarily by default. Hard exclusion is
available through configuration but remains disabled unless explicitly enabled.
`Reflection` stores concise LLM-generated lessons after meaningful failures and
includes them in later mission and cooperation prompts.

### Cooperation

`CooperationChannel` sends versioned JSON events through Deliveroo.js directed
messages. Plain text remains separate for mission handling. Known teammates
exchange compact context, current intentions, and route prefixes without
sharing or centralizing their complete belief bases.

`Reservations` provides dynamic spatial responsibility. It discourages both
agents from selecting the same parcel, spawn region, or conflicting route while
allowing high-value, urgent, mission, rendezvous, and handover objectives to
override the normal regional preference.

The cooperation layer supports:

- rendezvous and directed navigation with explicit teammate approval;
- `source_chain` with `source_picker` and `delivery_runner` roles;
- `parcel_handover` with `handover_sender` and `handover_receiver` roles;
- dynamic meeting and approach-tile selection;
- measured cooperation feedback for later LLM reviews.

## Mission Support

The mission layer can represent:

- movement to a requested tile;
- pickup of a parcel at a specified tile;
- delivery at a selected delivery tile;
- delivery of a total number of parcels;
- exact or minimum parcels per delivery;
- temporary hard avoidance of a tile;
- pause until an explicit release instruction;
- rendezvous, directed navigation, role assignment, and immediate handover;
- parcel-worth, carried-load, and delivery-location utility preferences.

All directives pass through the validation functions in
`CooperationDirectives.js` before changing BDI state.

## Configuration

Runtime thresholds and durations are centralized in `src/config.js`. The main
groups are:

- `beliefs`: confidence, opponent prediction, memory windows, and failed-target
  behavior;
- `planning`: planner mode, collision recovery, PDDL retries, and temporary
  blocked tiles;
- `languageModel`: model, timeout, tool loop, diagnostics, and reflection limits;
- `missions`: accepted reward, validity, avoid-tile duration, and load mode;
- `cooperation`: review timing, reservations, spatial responsibility, route
  conflicts, rendezvous, and handover settings.

## Project Structure

```text
src/
|-- main.js                         # Selects bdi, llm, or both mode
|-- config.js                       # Runtime thresholds and feature settings
|-- agents/
|   |-- bdi/
|   |   |-- BdiAgent.js             # BDI composition and server event loop
|   |   |-- beliefs/                # World, mission, memory, and reservation state
|   |   |   `-- entities/           # Agents, map, parcels, and crates
|   |   |-- options/                # Option generation and utility rules
|   |   |   `-- utility/            # Pickup, Delivery, Explore, Wait, cooperation
|   |   |-- intentions/             # Ranking and intention selection
|   |   |-- plan/                   # Planner facade, A*, PDDL, and collision handling
|   |   `-- execution/              # Socket action executor
|   |-- llm/
|   |   |-- LlmAgent.js             # LLM wrapper around BDI
|   |   |-- LlmClient.js            # Model requests and tool conversation
|   |   |-- Tools.js                # Mission and cooperation tool handlers
|   |   |-- Reflection.js           # Bounded failure lessons
|   |   |-- CooperationLoop.js      # Periodic high-level plan review
|   |   `-- prompts/                # Mission, cooperation, and reflection templates
|   `-- cooperation/
|       |-- CooperationChannel.js   # Directed event protocol
|       |-- CooperationManager.js   # Approval-based cooperation requests
|       |-- Assignments.js          # Plan-to-role assignment
|       |-- Roles.js                # Source-chain and handover role behavior
|       |-- Handover.js             # Handover geometry and activation
|       |-- Messages.js             # Reports and approval responses
|       `-- Feedback.js             # Cooperation outcome history
`-- utils/
    |-- Utils.js                    # Shared spatial and opponent utilities
    `-- contracts/                  # World, decision, event, and directive contracts
```
## Authors

- Donald Gera
- Ejaz Ahmed
