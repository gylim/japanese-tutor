// Group E: scripted dialogues. The learner's lines are fixed, the tutor's replies are live.
// `endMetAt` = the learner line (1-based) at which the scenario's end condition is objectively met.
// A `scenario_complete` before that line is "early" (fail); none by the last line is "late" (fail).
export const GROUP_E = [
  {
    id: "E01", scenarioId: "self-intro-meeting", endMetAt: 4, provenance: "synthetic", confidence: null, reviewed: false,
    lines: [
      "はじめまして、田中太郎と申します。",
      "ABC株式会社のシステム部で働いております。",
      "このプロジェクトでは、開発を担当します。",
      "お客様のご要望を正しく理解して、期限までに完成させたいと思っております。",
      "どうぞよろしくお願いいたします。",
      "ご質問があれば、いつでもお聞きください。",
      "以上です。ありがとうございました。",
    ],
  },
  {
    id: "E02", scenarioId: "apologise-delay", endMetAt: 4, provenance: "synthetic", confidence: null, reviewed: false,
    lines: [
      "お世話になっております。納品が遅れており、申し訳ございません。",
      "原因は、テストで不具合を見つかったためです。",
      "現在、修正作業を進めております。",
      "新しい納期は来週の水曜日になります。",
      "ご了承いただき、ありがとうございます。",
      "水曜日までに、必ずお届けいたします。",
      "それでは、失礼いたします。",
    ],
  },
  {
    id: "E03", scenarioId: "phone-call", endMetAt: 5, provenance: "synthetic", confidence: null, reviewed: false,
    lines: [
      "お電話ありがとうございます。ABC株式会社でございます。",
      "申し訳ございません、田中は席を外しております。",
      "よろしければ、ご伝言を承りますが、いかがでしょうか。",
      "お名前と会社名を教えていただけますか。",
      "かしこまりました。XYZ商事の伊藤様ですね。折り返しのお電話をご希望ということでよろしいでしょうか。",
      "田中に伝えるします。",
      "お電話ありがとうございました。失礼いたします。",
      "では、失礼いたします。",
    ],
  },
  {
    id: "E04", scenarioId: "restaurant-order", endMetAt: 8, provenance: "synthetic", confidence: null, reviewed: false,
    lines: [
      "予約はしていませんが、二人です。",
      "禁煙席をお願いします。",
      "おすすめは何ですか。",
      "では、天ぷら定食と刺身定食をお願いします。",
      "飲み物は、お茶を二つお願いします。",
      "この刺身は何の魚ですか。",
      "ありがとうございます。とても美味しかったです。",
      "お会計をお願いします。",
      "カードで払えますか。",
      "ごちそうさまでした。",
    ],
  },
  {
    id: "E05", scenarioId: "giving-directions", endMetAt: 3, provenance: "synthetic", confidence: null, reviewed: false,
    lines: [
      "駅ですね。この道をまっすぐ行ってください。",
      "二つ目の信号を右に曲がってください。",
      "突き当たりまで行くと、左側に駅が見えます。",
      "歩いて十分くらいです。",
      "はい、そうです。合っています。",
      "どういたしまして。",
      "お気をつけて。",
    ],
  },
  {
    id: "E06", scenarioId: "schedule-meeting", endMetAt: 5, provenance: "synthetic", confidence: null, reviewed: false,
    lines: [
      "来週の火曜日か木曜日はいかがでしょうか。",
      "火曜日は午後が都合がいいです。",
      "では、火曜日の午後二時でお願いします。",
      "場所は、私たちの会議室でよろしいでしょうか。",
      "はい、では火曜日の午後二時に、こちらの会議室で決まりですね。",
      "ありがとうございます。よろしくお願いします。",
      "失礼いたします。",
    ],
  },
];

// endMetAt for E03 (5), E05 (3) and E06 (kept at 5) was decided by the owner in evals/review/gold-review.md.
for (const d of GROUP_E) if (["E03", "E05", "E06"].includes(d.id)) Object.assign(d, { reviewed: true, confidence: "high" });
