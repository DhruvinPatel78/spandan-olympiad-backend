const { EXTRA_TYPES, WICKET_TYPES } = require("../models/event");

const MAX_WICKETS = 10;

const isCricketSportName = (name = "") => {
  const n = String(name || "")
    .trim()
    .toLowerCase();
  return n.includes("cricket");
};

const emptyExtras = () => ({
  wides: 0,
  noballs: 0,
  byes: 0,
  legbyes: 0,
  penalty: 0,
});

const ensureCricketState = (event) => {
  if (!event.cricket || typeof event.cricket !== "object") {
    event.cricket = {
      innings: [],
      currentInningsIndex: -1,
      strikerId: null,
      nonStrikerId: null,
      bowlerId: null,
      lastBowlerId: null,
      awaitingNewBatter: false,
      awaitingNewBowler: false,
    };
  }
  if (!Array.isArray(event.cricket.innings)) {
    event.cricket.innings = [];
  }
  return event.cricket;
};

const idStr = (value) => {
  if (!value) return "";
  if (typeof value === "object") return String(value._id || value.id || "");
  return String(value);
};

const oversFromLegalBalls = (legalBalls = 0) => {
  const balls = Math.max(0, Number(legalBalls) || 0);
  const whole = Math.floor(balls / 6);
  const rem = balls % 6;
  return { overs: whole, balls: rem, display: `${whole}.${rem}`, totalBalls: balls };
};

const currentInnings = (event) => {
  const cricket = ensureCricketState(event);
  const idx = Number(cricket.currentInningsIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= cricket.innings.length) {
    return null;
  }
  return cricket.innings[idx];
};

const legalBallsInCurrentOver = (innings) => {
  if (!innings || !Array.isArray(innings.balls) || !innings.balls.length) {
    return 0;
  }
  const last = innings.balls[innings.balls.length - 1];
  const over = Number(last.over) || 0;
  return innings.balls.filter(
    (b) => Number(b.over) === over && b.isLegal !== false,
  ).length;
};

const nextBallPlacement = (innings) => {
  const legalBalls = Number(innings?.legalBalls) || 0;
  const over = Math.floor(legalBalls / 6);
  const ballInOver = (legalBalls % 6) + 1;
  return { over, ballInOver };
};

const recomputeInningsTotals = (innings) => {
  const extras = emptyExtras();
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const ball of innings.balls || []) {
    runs += Number(ball.totalRuns) || 0;
    if (ball.isWicket && ball.wicketType !== "retired") {
      wickets += 1;
    }
    if (ball.isLegal !== false) {
      legalBalls += 1;
    }
    const type = ball.extraType;
    const extraRuns = Number(ball.extraRuns) || 0;
    if (type === "wide") extras.wides += extraRuns;
    else if (type === "noball") extras.noballs += extraRuns;
    else if (type === "bye") extras.byes += extraRuns;
    else if (type === "legbye") extras.legbyes += extraRuns;
    else if (type === "penalty") extras.penalty += extraRuns;
  }

  innings.runs = runs;
  innings.wickets = wickets;
  innings.legalBalls = legalBalls;
  innings.extras = extras;
  return innings;
};

const syncTeamScoresFromCricket = (event) => {
  const cricket = ensureCricketState(event);
  let team1Runs = 0;
  let team2Runs = 0;
  for (const inn of cricket.innings || []) {
    const batting = idStr(inn.battingTeam);
    if (batting === idStr(event.team1)) team1Runs = Number(inn.runs) || 0;
    if (batting === idStr(event.team2)) team2Runs = Number(inn.runs) || 0;
  }
  event.team1Score = team1Runs;
  event.team2Score = team2Runs;
};

const deriveBatFirst = (team1, team2, tossWinner, electedTo) => {
  const toss = idStr(tossWinner);
  const t1 = idStr(team1);
  const t2 = idStr(team2);
  const other = toss === t1 ? t2 : t1;
  if (electedTo === "bat") return toss;
  if (electedTo === "bowl") return other;
  return null;
};

const buildScorecard = (innings, { maxOvers } = {}) => {
  const battingMap = new Map();
  const bowlingMap = new Map();
  const order = [];

  const ensureBatter = (playerId) => {
    const id = idStr(playerId);
    if (!id) return null;
    if (!battingMap.has(id)) {
      battingMap.set(id, {
        playerId: id,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false,
        wicketType: null,
        bowlerId: null,
        fielderId: null,
        onStrike: false,
        isNonStriker: false,
      });
      order.push(id);
    }
    return battingMap.get(id);
  };

  const ensureBowler = (playerId) => {
    const id = idStr(playerId);
    if (!id) return null;
    if (!bowlingMap.has(id)) {
      bowlingMap.set(id, {
        playerId: id,
        balls: 0,
        maidens: 0,
        runs: 0,
        wickets: 0,
        wides: 0,
        noballs: 0,
      });
    }
    return bowlingMap.get(id);
  };

  // Track maiden overs: runs conceded in each over by bowler
  const overRunsByBowler = new Map(); // key `${bowlerId}:${over}` -> runs

  for (const ball of innings.balls || []) {
    const batter = ensureBatter(ball.batsman);
    const bowler = ensureBowler(ball.bowler);
    ensureBatter(ball.nonStriker);

    const runsOffBat = Number(ball.runsOffBat) || 0;
    const extraRuns = Number(ball.extraRuns) || 0;
    const totalRuns = Number(ball.totalRuns) || 0;
    const extraType = ball.extraType || null;

    if (batter) {
      // Balls faced: legal deliveries + no-balls faced by batter (not wides)
      if (ball.isLegal !== false || extraType === "noball") {
        if (extraType !== "wide") {
          batter.balls += 1;
        }
      }
      if (extraType !== "wide" && extraType !== "bye" && extraType !== "legbye") {
        batter.runs += runsOffBat;
        if (runsOffBat === 4) batter.fours += 1;
        if (runsOffBat === 6) batter.sixes += 1;
      }
      if (ball.isWicket && idStr(ball.dismissedPlayer) === idStr(ball.batsman)) {
        batter.out = ball.wicketType !== "retired";
        batter.wicketType = ball.wicketType || null;
        batter.bowlerId = idStr(ball.bowler) || null;
        batter.fielderId = idStr(ball.fielder) || null;
      } else if (
        ball.isWicket &&
        idStr(ball.dismissedPlayer) &&
        idStr(ball.dismissedPlayer) !== idStr(ball.batsman)
      ) {
        const dismissed = ensureBatter(ball.dismissedPlayer);
        if (dismissed) {
          dismissed.out = ball.wicketType !== "retired";
          dismissed.wicketType = ball.wicketType || null;
          dismissed.bowlerId = idStr(ball.bowler) || null;
          dismissed.fielderId = idStr(ball.fielder) || null;
        }
      }
    }

    if (bowler) {
      const overKey = `${idStr(ball.bowler)}:${Number(ball.over) || 0}`;
      if (!overRunsByBowler.has(overKey)) overRunsByBowler.set(overKey, 0);

      // Bowling runs: bat runs + wides + noballs (not byes/legbyes)
      let bowlRuns = 0;
      if (extraType === "wide" || extraType === "noball") {
        bowlRuns = totalRuns;
        if (extraType === "wide") bowler.wides += extraRuns;
        if (extraType === "noball") bowler.noballs += extraRuns;
      } else if (extraType === "bye" || extraType === "legbye" || extraType === "penalty") {
        bowlRuns = 0;
      } else {
        bowlRuns = runsOffBat;
      }
      bowler.runs += bowlRuns;
      overRunsByBowler.set(overKey, (overRunsByBowler.get(overKey) || 0) + bowlRuns);

      if (ball.isLegal !== false) {
        bowler.balls += 1;
      }

      if (
        ball.isWicket &&
        ball.wicketType &&
        !["runout", "retired", "obstructing", "handled", "timedout"].includes(
          ball.wicketType,
        )
      ) {
        bowler.wickets += 1;
      }
    }
  }

  // Maidens: completed overs with 0 bowling runs
  for (const [key, overRuns] of overRunsByBowler.entries()) {
    const [bowlerId, overStr] = key.split(":");
    const overNum = Number(overStr);
    const legalInOver = (innings.balls || []).filter(
      (b) => idStr(b.bowler) === bowlerId && Number(b.over) === overNum && b.isLegal !== false,
    ).length;
    if (legalInOver >= 6 && overRuns === 0) {
      const bowler = bowlingMap.get(bowlerId);
      if (bowler) bowler.maidens += 1;
    }
  }

  const batting = order.map((id) => {
    const row = battingMap.get(id);
    return {
      ...row,
      strikeRate:
        row.balls > 0 ? Number(((row.runs / row.balls) * 100).toFixed(1)) : 0,
    };
  });

  const bowling = [...bowlingMap.values()].map((row) => {
    const ov = oversFromLegalBalls(row.balls);
    return {
      ...row,
      overs: ov.display,
      economy:
        row.balls > 0
          ? Number(((row.runs / row.balls) * 6).toFixed(2))
          : 0,
    };
  });

  const ov = oversFromLegalBalls(innings.legalBalls);
  return {
    battingTeam: idStr(innings.battingTeam),
    bowlingTeam: idStr(innings.bowlingTeam),
    started: Boolean(innings.started),
    ended: Boolean(innings.ended),
    target: innings.target == null ? null : Number(innings.target),
    runs: Number(innings.runs) || 0,
    wickets: Number(innings.wickets) || 0,
    legalBalls: Number(innings.legalBalls) || 0,
    overs: ov.display,
    maxOvers: maxOvers == null ? null : Number(maxOvers),
    extras: innings.extras || emptyExtras(),
    extrasTotal:
      (innings.extras?.wides || 0) +
      (innings.extras?.noballs || 0) +
      (innings.extras?.byes || 0) +
      (innings.extras?.legbyes || 0) +
      (innings.extras?.penalty || 0),
    batting,
    bowling,
  };
};

const enrichEventCricket = (eventJson) => {
  if (!eventJson || typeof eventJson !== "object") return eventJson;
  const cricket = eventJson.cricket;
  if (!cricket || typeof cricket !== "object") return eventJson;
  const maxOvers = eventJson.maxOvers;
  const innings = Array.isArray(cricket.innings) ? cricket.innings : [];
  cricket.scorecards = innings.map((inn) =>
    buildScorecard(inn, { maxOvers }),
  );
  const idx = Number(cricket.currentInningsIndex);
  const cur =
    Number.isInteger(idx) && idx >= 0 && idx < innings.length
      ? innings[idx]
      : null;
  if (cur) {
    const ov = oversFromLegalBalls(cur.legalBalls);
    const legal = Number(cur.legalBalls) || 0;
    const currentOver =
      legal > 0 && legal % 6 === 0
        ? Math.floor(legal / 6) - 1
        : Math.floor(legal / 6);
    cricket.live = {
      inningsIndex: idx,
      runs: cur.runs,
      wickets: cur.wickets,
      overs: ov.display,
      legalBalls: cur.legalBalls,
      currentOver,
      thisOver: (cur.balls || []).filter(
        (b) => Number(b.over) === currentOver,
      ),
    };
  } else {
    cricket.live = null;
  }
  return eventJson;
};

const inningsCompleteReason = (innings, maxOvers) => {
  if (!innings || !innings.started || innings.ended) return null;
  if ((Number(innings.wickets) || 0) >= MAX_WICKETS) return "all_out";
  const maxBalls = (Number(maxOvers) || 0) * 6;
  if (maxBalls > 0 && (Number(innings.legalBalls) || 0) >= maxBalls) {
    return "overs_complete";
  }
  if (
    innings.target != null &&
    (Number(innings.runs) || 0) >= Number(innings.target)
  ) {
    return "target_chased";
  }
  return null;
};

const normalizeBallInput = (body = {}) => {
  const extraTypeRaw = body.extraType;
  const extraType =
    extraTypeRaw === undefined || extraTypeRaw === null || extraTypeRaw === ""
      ? null
      : String(extraTypeRaw).toLowerCase();
  if (extraType && !EXTRA_TYPES.includes(extraType)) {
    return { error: "Invalid extra type." };
  }

  let runsOffBat = Number(body.runsOffBat);
  if (!Number.isFinite(runsOffBat) || runsOffBat < 0) runsOffBat = 0;
  runsOffBat = Math.floor(runsOffBat);

  let extraRuns = Number(body.extraRuns);
  if (!Number.isFinite(extraRuns) || extraRuns < 0) extraRuns = 0;
  extraRuns = Math.floor(extraRuns);

  // Defaults for wides / no-balls: at least 1 extra
  if ((extraType === "wide" || extraType === "noball") && extraRuns < 1) {
    extraRuns = 1;
  }
  if (!extraType) extraRuns = 0;

  const isWicket = Boolean(body.isWicket);
  let wicketType = body.wicketType
    ? String(body.wicketType).toLowerCase().replace(/[\s_-]+/g, "")
    : null;
  // normalize aliases
  const wicketAlias = {
    run_out: "runout",
    "run-out": "runout",
    hit_wicket: "hitwicket",
    "hit-wicket": "hitwicket",
    retiredhurt: "retired",
    "retiredhurt": "retired",
  };
  if (wicketType && wicketAlias[wicketType]) wicketType = wicketAlias[wicketType];
  if (isWicket && wicketType && !WICKET_TYPES.includes(wicketType)) {
    return { error: "Invalid wicket type." };
  }
  if (isWicket && !wicketType) {
    return { error: "Wicket type is required." };
  }

  const isLegal = !(extraType === "wide" || extraType === "noball");

  let totalRuns = 0;
  if (extraType === "wide") {
    totalRuns = extraRuns; // wides don't include bat runs typically; runs off wide are in extraRuns
  } else if (extraType === "noball") {
    totalRuns = extraRuns + runsOffBat;
  } else if (extraType === "bye" || extraType === "legbye") {
    totalRuns = extraRuns;
    runsOffBat = 0;
  } else if (extraType === "penalty") {
    totalRuns = extraRuns;
    runsOffBat = 0;
  } else {
    totalRuns = runsOffBat;
  }

  return {
    runsOffBat,
    extraType,
    extraRuns,
    isWicket,
    wicketType: isWicket ? wicketType : null,
    dismissedPlayer: body.dismissedPlayer || null,
    fielder: body.fielder || null,
    isLegal,
    totalRuns,
  };
};

const applyStrikeRotation = (cricket, ball) => {
  let striker = idStr(cricket.strikerId);
  let nonStriker = idStr(cricket.nonStrikerId);

  const runsForStrike =
    ball.extraType === "wide"
      ? Number(ball.extraRuns) || 0 // all wide runs count for strike change if odd (simplified: use totalRuns)
      : ball.extraType === "bye" || ball.extraType === "legbye"
        ? Number(ball.extraRuns) || 0
        : ball.extraType === "noball"
          ? Number(ball.runsOffBat) || 0
          : Number(ball.runsOffBat) || 0;

  if (runsForStrike % 2 === 1) {
    const tmp = striker;
    striker = nonStriker;
    nonStriker = tmp;
  }

  // End of over (legal ball completed the over): swap ends
  if (ball.isLegal && Number(ball.ballInOver) === 6) {
    const tmp = striker;
    striker = nonStriker;
    nonStriker = tmp;
    cricket.awaitingNewBowler = true;
    cricket.lastBowlerId = cricket.bowlerId;
    cricket.bowlerId = null;
  }

  cricket.strikerId = striker || null;
  cricket.nonStrikerId = nonStriker || null;
};

module.exports = {
  MAX_WICKETS,
  EXTRA_TYPES,
  WICKET_TYPES,
  isCricketSportName,
  emptyExtras,
  ensureCricketState,
  idStr,
  oversFromLegalBalls,
  currentInnings,
  legalBallsInCurrentOver,
  nextBallPlacement,
  recomputeInningsTotals,
  syncTeamScoresFromCricket,
  deriveBatFirst,
  buildScorecard,
  enrichEventCricket,
  inningsCompleteReason,
  normalizeBallInput,
  applyStrikeRotation,
};
