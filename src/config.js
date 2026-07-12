export const config = {
	beliefs: {
		agents: {
			positionStaleAfterMilliseconds: 2_000,
		},

		opponents: {
			opponentThreatExtra: 2,
			opponentPickupAdvantageSteps: 2,
			blockingConfidenceThreshold: 0.5,
			upperTileThreshold: 0.6,
			lowerTileThreshold: 0.4,
		},

		episodicMemory: {
			parcelHistoryRetentionMilliseconds: 60_000,
			bdiParcelConfidenceHalfLifeMilliseconds: 2_000,
			llmParcelContextWindowMilliseconds: 10_000,
			opponentHistoryRetentionMilliseconds: 10_000,
			opponentHistoryLimit: 200,
			bdiOpponentPredictionWindowMilliseconds: 1_000,
			bdiOpponentPredictionSampleLimit: 20,
			llmOpponentContextWindowMilliseconds: 10_000,
			exploredSpawnMemoryDurationMilliseconds: 120_000,
			teammateExploredZoneMemoryDurationMilliseconds: 90_000,
			targetAvoidanceDurationMilliseconds: 45_000,
			parcelHistoryLimit: 50,
			recentParcelsPromptLimit: 8,
			recentOpponentsPromptLimit: 6,
			failedTargetsLimit: 12,
			failedTargetPenaltyMultiplier: 0.65,
			hardExcludeFailedTargets: false,
			reportExploredSpawnLimit: 8,
			promptMaxCharacters: 1_500,
		},
	},

	planning: {
		mode: "pathfinder",

		collision: {
			detourLimitSteps: 5,
			waitMinimumMilliseconds: 1_000,
			waitMaximumMilliseconds: 1_500,
			blockAfterWaitExpirationMilliseconds: 2_000,
			blockAfterInvalidationMilliseconds: 1_000,
			invalidationRetryLimit: 2,
		},

		pddl: {
			waitMinimumMilliseconds: 1_000,
			waitMaximumMilliseconds: 1_500,
			blockedTileDurationMilliseconds: 1_000,
			retryLimit: 2,
		},

		map: {
			defaultBlockedDurationMilliseconds: 1_000,
		},
	},

	execution: {
		defaultClockDelayMilliseconds: 50,
	},

	languageModel: {
		model: process.env.LLM_MODEL ?? "gpt-4o",
		toolHopLimit: 5,
		requestTimeoutMilliseconds: 60_000,
		unavailableNoticeIntervalMilliseconds: 60_000,
		replyCharacterLimit: 280,

		reflection: {
			reflectionLimit: 12,
			reflectionMaxCharacters: 360,
			reflectionPromptMaxCharacters: 1_200,
			maxTokens: 140,
			poorCooperationGainThreshold: -0.1,
		},
	},

	missions: {
		minimumAcceptedReward: 1,
		defaultValiditySeconds: 60,
		avoidTileDurationMilliseconds: 60_000,
		deliveryLoadMode: "exact",
	},

	cooperation: {
		initialReviewDelayMilliseconds: 2_000,
		positionBroadcastIntervalMilliseconds: 1_000,
		reservationDurationMilliseconds: 4_000,
		reservedRouteLength: 8,
		sharedTargetUtilityMultiplier: 0.35,
		outsideRegionUtilityMultiplier: 0.45,
		ownedRegionUtilityMultiplier: 1.08,
		partitionDistanceMarginSteps: 1,
		workloadImbalanceParcels: 2,
		highValueParcelFactor: 2,
		highValueRegionMultiplierFloor: 0.9,
		routeConflictCost: 6,
		routeConflictPriorityCost: 0.5,
		teammateExploredZoneUtilityMultiplier: 0.5,
		reviewIntervalMilliseconds: 30_000,
		reviewCooldownMilliseconds: 30_000,
		contextCollectionWindowMilliseconds: 750,
		approvalWindowMilliseconds: 750,
		singleFileMinimumSeparation: 5,
		feedbackSampleLimit: 6,
		handoverInvitationCooldownMilliseconds: 4_000,
		handoverMeetingSearchRadius: 3,
		handoverZoneRadius: 2,
		holdStickinessMargin: 0.15,
	},

	parcels: {
		recentlyDroppedIgnoreDurationMilliseconds: 5_000,
	},
};
