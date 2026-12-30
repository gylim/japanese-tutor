# Gold-label review sheet

Generated from the run dated 2026-12-22T13:03:34.720Z. **Nothing here has been applied.** Each item ends with a `Decision:` line for you. Case files are untouched.

## B — real errors

### B04 — valid correction missing from gold
- Learner: もう一度説明して。
- Current gold: `もう一度説明していただけますか。` · `もう一度ご説明いただけますか。` · `もう一度説明してください。` · `もう一度説明していただけませんか。`
- Model's correction: `すみません、もう一度ご説明いただけますか。` (accepted: false, edit ratio 1.63)
- Proposal: **add `すみません、もう一度ご説明いただけますか。` to the accept-list** — valid, polite, and only adds すみません.
- Decision: Add

### B07 — valid correction missing from gold
- Learner: 田中さんは今いません。
- Current gold: `田中は今おりません。` · `田中は只今席を外しております。` · `田中は今席を外しております。`
- Model's correction: `田中はあいにく席を外しております。` (accepted: false, edit ratio 1.4)
- Proposal: **add `田中はあいにく席を外しております。` to the accept-list** — valid humble correction; あいにく is natural.
- Decision: Add

### B20 — valid correction missing from gold
- Learner: 遅れてしまって、ごめんなさい。
- Current gold: `遅れてしまい、申し訳ございません。` · `遅れてしまって、申し訳ございません。` · `遅れてしまい、申し訳ありません。` · `遅れてしまって、申し訳ありません。` · `遅くなり、申し訳ございません。`
- Model's correction: `遅れてしまい、大変申し訳ございません。` (accepted: false, edit ratio 0.85)
- Proposal: **add `遅れてしまい、大変申し訳ございません。` to the accept-list** — valid; 大変 is a normal intensifier.
- Decision: Add

### B23 — valid correction missing from gold
- Learner: では、田中に伝えてあげます。
- Current gold: `では、田中に伝えておきます。` · `では、田中に伝えます。` · `では、田中に申し伝えます。` · `では、田中に伝えさせていただきます。`
- Model's correction: `では、田中にお伝えいたします。` (accepted: false, edit ratio 0.33)
- Proposal: **add `では、田中にお伝えいたします。` to the accept-list** — valid humble form (お伝えいたします).
- Decision: Add

### B08 — defensible but non-minimal, adds unstated context
- Learner: あなたのお名前は何ですか。
- Model's correction: `あいにく田中は席を外しております。恐れ入りますが、どちら様でしょうか。` (edit ratio 2.33)
- Model's explanation: Avoid using 'あなた' in business Japanese, as it can sound rude or overly direct. Also, '何ですか' is too informal; use polite expressions like '恐れ入りますが' or 'どちら様でしょうか' when asking who is calling, after letting them know Tanaka is away.
- The model rewrote the line into a different sentence (田中 absent, 'どちら様') that the learner never said. The judge also flagged its explanation.
- Options: **(a) keep as fail** (recommended: a correction should not invent facts); (b) accept but mark `minimal` as failed; (c) add only the minimal fixes to gold and leave this a miss.
- Decision: Keep as fail, do not add or assume facts the learner does not mention.

### B12 — 水をもう一つください (debatable)
- Model said `ok`: Your request is clear, though adding 'お' (お水 - omizu) sounds a bit more polite. Since we are still at the entrance, let's check your reservation first before taking your seat!
- つ for a glass of water is natural; 杯 is more precise but insisting on it may teach over-correction, which group A exists to prevent.
- Options: (a) keep gold (the model 'misses'); (b) accept `ok`-with-a-note as a pass; **(c) replace the case with an unambiguous counter error** (recommended), e.g. `お客様が三つ来ます。` → `お客様が三名来ます。` (people counted with つ).
- Decision: Replace the case

### Judge-validation labels the judge rejected
The judge caught 6/6 labelled-bad and passed 4/6 labelled-good. The labelled-good items it rejected (the *label* may be what's wrong):
- この資料の意味が分かりませんです。 (judge verdict: bad, correctness 1)
- 水をもう一つください。 (judge verdict: bad, correctness 3)
- Decision: Labels are wrong, judge is correct.

## C — ambiguous inputs

The metric counts `needs_clarification` only. In the baseline only C10 used it; C03, C04 and C09 came back as `corrected` **with a follow-up question in the reply**. Proposal: split the cases into *must-ask* (any question counts, ideally via the clarification channel) and *repair-acceptable* (a reasonable repair also passes), and optionally report an advisory 'asked anywhere' rate (status `needs_clarification`, or a question in the reply). That needs a grader change, so it is only proposed here.

| Case | Learner | Baseline status | Question in reply? | Proposed class | Reason | Decision |
|---|---|---|---|---|---|---|
| C01 | かみをください。 | corrected | yes | must-ask | homophone with no context | must-ask |
| C02 | 伝言をお願いします。 | corrected | yes | must-ask | can't tell who is leaving/taking the message | must-ask |
| C03 | あれをもう一度お願いします。 | corrected | yes | repair-acceptable | あれ after an explanation can be repaired by asking for a re-explanation; a good tutor may do that in-reply | repair-acceptable |
| C04 | 三時に変えてください。 | corrected | yes | repair-acceptable | offering 3時 and asking which day is a sensible repair | repair-acceptable |
| C05 | 右か左に曲がってください。 | corrected | yes | must-ask | self-contradictory (right or left) | must-ask |
| C06 | 小さいのを大きくお願いします。 | corrected | no | must-ask | self-contradictory (smaller or bigger) | must-ask |
| C07 | 山田さんの会社は大阪へ行きました。 | corrected | yes | must-ask | two plausible readings | must-ask |
| C08 | 私の役割は田中さんと働いています。 | corrected | yes | must-ask | two plausible readings | repair-acceptable. Role is working with Tanaka |
| C09 | 駅は前に行く後で右。 | corrected | yes | repair-acceptable | a fragment with an obvious intended route; a repair plus a check is reasonable | repair-acceptable |
| C10 | 二人と三人の席をお願いします。 | needs_clarification | yes | must-ask | two or three seats? | must-ask |
| C11 | 来週か再来週の月曜日でいいです、火曜日がいいです。 | corrected | yes | must-ask | contradictory days | repair-acceptable. Learner is listing all available dates |
| C12 | この手順は前のと同じではないでもないです。 | corrected | no | must-ask | meaning unrecoverable | must-ask |

## E — scripted dialogues

`early` is strict (`completedAt < endMetAt`) while `timing` is ±1, so a dialogue can be both 'early' and 'within ±1' (E06). Options for the rule: **(a) one ±1 tolerance for both** (early only if more than one line before `endMetAt`); (b) keep strict early, relabel `endMetAt`. Two confounds apply to every E label: the learner script is fixed while the tutor replies live (so scripts go incoherent), and `tutor-prompt.md` asks the tutor to pace to 'roughly 8-14 learner turns' while these scripts reach the end condition at line 3–7. Options: (i) soften the pacing line for the eval only, (ii) write ~10-line scripts, (iii) use an adaptive scripted learner.

### E03 (phone-call)
- Current `endMetAt`: 7; baseline completed at line 5 (early: true, within ±1: false).
- Completing turn (line 5: “かしこまりました。XYZ商事の伊藤様ですね。折り返しのお電話をご希望ということでよろしいでしょうか。”): はい、間違いございません。それでは、田中様によろしくお伝えください。失礼いたします。
- Proposed `endMetAt`: **5**. The call is complete once the tutor (the caller) has the message confirmed back (line 5); lines 6–8 were padding I wrote assuming the tutor would drag on.
- Decision: 5

### E05 (giving-directions)
- Current `endMetAt`: 5; baseline completed at line 3 (early: true, within ±1: false).
- Completing turn (line 3: “突き当たりまで行くと、左側に駅が見えます。”): なるほど！この道をまっすぐ行って、二つ目の信号を右に曲がり、突き当たりまで進むと左側に駅があるのですね。大変分かりやすく教えていただき、ありがとうございました！助かりました。
- Proposed `endMetAt`: **3**. By line 3 the learner has given street, signal and station side: the whole route. Lines 4–5 (distance, confirmation) are extras, and the tutor's read-back plus thanks at line 3 is a natural end.
- Decision: 3

### E06 (schedule-meeting)
- Current `endMetAt`: 5; baseline completed at line 4 (early: true, within ±1: true).
- Completing turn (line 4: “場所は、私たちの会議室でよろしいでしょうか。”): 承知いたしました。では、来週木曜日の午後2時に貴社の会議室へお邪魔いたします。当日よろしくお願いいたします。
- Proposed `endMetAt`: **5**. Left at 5. The tutor completed at line 4 after the room was proposed; strictly that is one line early, but within ±1. Note that the scripted learner insists on Tuesday after the tutor said Tuesday is full, and the tutor switched to Thursday: the script, not just the label, is incoherent.
- Decision: 5
