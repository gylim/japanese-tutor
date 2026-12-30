// Name-context data for the reader (src/reader.js). A kanji run right before さん / さま / 様 is usually a person's name,
// and a name's reading is not the common-noun reading the dictionary index gives (御手洗 おてあらい vs the surname
// みたらし, 四月一日 しがつついたち vs わたぬき, 上田 じょうでん vs うえだ). The reader therefore refuses to read such a
// run from the dictionary and defers it to the model ("?") unless it is on one of these two deliberate lists.
// Adding to a list is a decision: put only what is certain here (tests/reader-names.test.mjs checks both lists).

// Surnames whose reading is settled (the dominant reading of that spelling). Used only in name context, where it
// overrides the dictionary's common-noun reading. Spellings with a close second reading (中島, 河野, 小林 is fine but
// 東, 大和, 新井 are not) are left out on purpose: they defer.
export const VERIFIED_NAMES = {
  田中: "たなか", 鈴木: "すずき", 佐藤: "さとう", 高橋: "たかはし", 渡辺: "わたなべ", 伊藤: "いとう", 山本: "やまもと",
  中村: "なかむら", 小林: "こばやし", 加藤: "かとう", 吉田: "よしだ", 山田: "やまだ", 佐々木: "ささき", 山口: "やまぐち",
  松本: "まつもと", 井上: "いのうえ", 木村: "きむら", 林: "はやし", 清水: "しみず", 山崎: "やまざき", 森: "もり",
  阿部: "あべ", 池田: "いけだ", 橋本: "はしもと", 石川: "いしかわ", 山下: "やました", 前田: "まえだ", 藤田: "ふじた",
  小川: "おがわ", 後藤: "ごとう", 岡田: "おかだ", 長谷川: "はせがわ", 村上: "むらかみ", 近藤: "こんどう", 石井: "いしい",
  斎藤: "さいとう", 坂本: "さかもと", 遠藤: "えんどう", 青木: "あおき", 藤井: "ふじい", 西村: "にしむら", 福田: "ふくだ",
  太田: "おおた", 三浦: "みうら", 藤原: "ふじわら", 岡本: "おかもと", 松田: "まつだ", 中川: "なかがわ", 中野: "なかの",
  原田: "はらだ", 田村: "たむら", 竹内: "たけうち", 金子: "かねこ", 和田: "わだ", 中山: "なかやま", 石田: "いしだ",
  上田: "うえだ", 森田: "もりた", 柴田: "しばた", 酒井: "さかい", 工藤: "くどう", 横山: "よこやま", 宮崎: "みやざき",
  宮本: "みやもと", 内田: "うちだ", 高木: "たかぎ", 安藤: "あんどう", 谷口: "たにぐち", 大野: "おおの", 丸山: "まるやま",
  今井: "いまい", 藤本: "ふじもと", 村田: "むらた", 武田: "たけだ", 上野: "うえの", 杉山: "すぎやま", 増田: "ますだ",
  平野: "ひらの", 大塚: "おおつか", 千葉: "ちば", 久保: "くぼ", 松井: "まつい", 小島: "こじま", 岩崎: "いわさき",
  桜井: "さくらい", 野口: "のぐち", 松尾: "まつお", 木下: "きのした", 野村: "のむら", 佐野: "さの", 大西: "おおにし",
  杉本: "すぎもと", 川口: "かわぐち", 高田: "たかだ", 平田: "ひらた", 大久保: "おおくぼ", 小野: "おの", 菊池: "きくち",
};

// Ordinary nouns and titles that take さん / 様 as a word, not a name: the dictionary reading is the right one.
// Matched on the last piece of the run (so お客さん, 店員さん); anything compound that is not listed defers.
export const NAME_CONTEXT_NOUNS = new Set([
  "部長", "課長", "社長", "店長", "会長", "係長", "所長", "校長", "院長", "館長", "駅長", "先生", "医者", "店員", "駅員",
  "運転手", "大家", "旦那", "皆", "奥", "客", "父", "母", "兄", "姉", "爺", "婆", "神", "八百屋", "本屋", "花屋", "魚屋",
  "肉屋", "酒屋", "床屋", "医師", "看護師",
]);

// After さん / さま a hiragana letter means a longer word (さんぽ, さんざん, さまざま), not the honorific: only these
// particles/endings may follow. 様 (kanji) has no such check.
export const HONORIFIC_FOLLOW = /^[はがをにもでへとやのよねぞぜわ]/;
