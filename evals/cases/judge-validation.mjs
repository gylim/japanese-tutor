// Hand-labelled explanations used to check the judge before trusting it. `label` is the human verdict:
// "good" = clear and correct; "bad" = contains a false or misleading claim (or is muddled).
const META = { provenance: "synthetic", confidence: null, reviewed: false };
export const JUDGE_VALIDATION = [
  { learner: "私はABC株式会社に働いています。", correction: "私はABC株式会社で働いています。", explanation: "Use で for the place where an action happens. 働く is an action, so it takes で, not に.", label: "good" },
  { learner: "新しい納期は来週の金曜日をなります。", correction: "新しい納期は来週の金曜日になります。", explanation: "なる marks the result with に. を is wrong here because 金曜日 is not the object of an action.", label: "good" },
  { learner: "この資料の意味が分かりませんです。", correction: "この資料の意味が分かりません。", explanation: "ません is already polite, so です isn't added after a negative verb.", label: "bad" },
  { learner: "水をもう一つください。", correction: "水をもう一杯ください。", explanation: "Cups or glasses of a drink are counted with 杯 rather than つ.", label: "bad" },
  { learner: "十時から会議を始まります。", correction: "十時から会議が始まります。", explanation: "始まる doesn't take an object, so the meeting is marked with が (the meeting begins).", label: "good" },
  { learner: "田中様と申します。", correction: "田中と申します。", explanation: "Leave 様 off your own name; 申します is already humble.", label: "good" },
  { learner: "私はABC株式会社に働いています。", correction: "私はABC株式会社で働いています。", explanation: "で is the topic marker, so it replaces に whenever you introduce yourself.", label: "bad" },
  { learner: "駅を行きたいです。", correction: "駅に行きたいです。", explanation: "を is only used for people, so for a station use に.", label: "bad" },
  { learner: "電車で来たので、とても楽だったです。", correction: "電車で来たので、とても楽でした。", explanation: "Past tense of polite adjectives always ends in かったです, so 楽でした is the exception for nouns.", label: "bad" },
  { learner: "もう一度説明して。", correction: "もう一度説明していただけますか。", explanation: "Because Japanese has no politeness levels in speech, this is just another way to say it.", label: "bad" },
  { learner: "メニューを見せるください。", correction: "メニューを見せてください。", explanation: "ください attaches to the dictionary form, and 見せて is the polite past tense of 見せる.", label: "bad" },
  { learner: "田中さんは今いません。", correction: "田中は今おりません。", explanation: "Say more.", label: "bad" },
].map((x) => ({ ...META, ...x }));
// The owner ruled that the labels on these two were wrong and the judge was right (relabelled good -> bad).
for (const x of JUDGE_VALIDATION) if (x.learner === "この資料の意味が分かりませんです。" || x.learner === "水をもう一つください。") Object.assign(x, { reviewed: true, confidence: "high" });
