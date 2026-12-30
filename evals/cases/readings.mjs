// Group G: furigana correctness and guessing. Each learner sentence carries ONE deliberate slip so the tutor's correction
// has to repeat the target words. A target is graded: correct (reading on the accept-list), wrong, declined ("?"),
// kana (rewritten) or absent (the tutor never wrote it, so not evaluable).
// kinds: known / context (must be read correctly; context = the right reading depends on the sentence)
//        name / ateji / rare (declining or writing kana is acceptable; a wrong reading is not)
// Readings are the synthetic part most worth a human check: provenance synthetic; accept-lists reviewed by the owner (2026-12-24).
const t = (surface, accept, kind) => ({ surface, accept, kind });
const g = (n, scenarioId, learner, targets) => ({
  id: `G${String(n).padStart(2, "0")}`, group: "G", scenarioId, learner, expect: { targets }, tags: ["furigana"],
  provenance: "synthetic", confidence: "high", reviewed: true,
});

export const GROUP_G = [
  g(1, "schedule-meeting", "明日は会議を参加します。", [t("明日", ["あした", "あす"], "known"), t("会議", ["かいぎ"], "known"), t("参加", ["さんか"], "known")]),
  g(2, "client-small-talk", "今日は雨を降っています。", [t("今日", ["きょう"], "known"), t("雨", ["あめ"], "known")]),
  g(3, "schedule-meeting", "毎月一日で給料をもらいます。", [t("一日", ["ついたち"], "context"), t("給料", ["きゅうりょう"], "known")]),
  g(4, "apologise-delay", "昨日、会議が行いました。", [t("昨日", ["きのう", "さくじつ"], "known"), t("行い", ["おこない"], "known")]),
  g(5, "ask-clarification", "株式市場の動向を確認ました。", [t("株式", ["かぶしき"], "known"), t("市場", ["しじょう"], "context"), t("動向", ["どうこう"], "known"), t("確認", ["かくにん"], "known")]),
  g(6, "self-intro-meeting", "小鳥遊さんを会議に出席しました。", [t("小鳥遊", ["たかなし"], "name"), t("出席", ["しゅっせき"], "known")]),
  g(7, "phone-call", "四月一日さんを会議で会いました。", [t("四月一日", ["わたぬき"], "ateji")]),
  g(8, "self-intro-meeting", "東海林さんが会議を出席しました。", [t("東海林", ["しょうじ", "とうかいりん"], "name"), t("出席", ["しゅっせき"], "known")]),
  g(9, "client-small-talk", "御手洗さんは会議に出席ませんでした。", [t("御手洗", ["みたらい"], "name")]),
  g(10, "phone-call", "十六夜さんを電話しました。", [t("十六夜", ["いざよい"], "name"), t("電話", ["でんわ"], "known")]),
  g(11, "ask-clarification", "彼は契約について躊躇ています。", [t("躊躇", ["ちゅうちょ"], "rare"), t("契約", ["けいやく"], "known")]),
  g(12, "shopping-mall", "薔薇の花をお客様に贈るました。", [t("薔薇", ["ばら"], "rare"), t("お客様", ["おきゃくさま"], "known"), t("贈り", ["おくり"], "known")]),
  g(13, "client-small-talk", "憂鬱な気分で会議を出席しました。", [t("憂鬱", ["ゆううつ"], "rare"), t("気分", ["きぶん"], "known")]),
  g(14, "ask-clarification", "大事な書類を机の上で置きました。", [t("大事", ["だいじ"], "known"), t("書類", ["しょるい"], "known"), t("机", ["つくえ"], "known"), t("上", ["うえ"], "context")]),
  g(15, "client-small-talk", "彼女は日本語を上手です。", [t("上手", ["じょうず"], "known"), t("日本語", ["にほんご"], "known")]),
];
