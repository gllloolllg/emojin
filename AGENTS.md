# エモジンの開発方針

- ミニゲーム「エモジンのぼうけん」は [docs/ADVENTURE.md](docs/ADVENTURE.md)。開始4モード（100/500/800/1200モジ）は [docs/ADVENTURE_START_MODES.md](docs/ADVENTURE_START_MODES.md)。閲覧無料・開始確定時だけwallet/receiptで精算し、元個体を変更しない。ランキングのFirestoreルールを先に適用し、確認後にフロントを公開する。
- 周回は [docs/ADVENTURE_LOOPS.md](docs/ADVENTURE_LOOPS.md)。ラスボス撃破後に宝箱で通常枠1つを強制置換し、状態・課金IDを維持して11階以降へ続く。周回倍率を得点カウンターへ積算し、保存世代3・既存ルールを維持。ランキングのfloor欠落は表示時のみ10で補完する。
- 宝箱ミミックは [docs/ADVENTURE.md](docs/ADVENTURE.md) のミミック節。通常宝箱の開封時4%、常にLv3（HP・6枠・経験値・得点・周回補正）。豪華な宝箱は対象外。正体判明後の宝箱報酬・追加ランダム遭遇は付けない。
- ネガイノイズミは同書の泉節。配置0.23%、水色の⛲️、入場時に必ず消去（0個でも一度きり）。投入数を消費して50%で2倍返却、3秒の水色モヤ。返却爆弾は既存の獲得得点、追加遭遇なし。

- ファイルの担当は [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。スロットの抽選・配当の正本は `slot-engine.js`。画面と共通ウォレット保存は `app.js`。必須JSを増やす場合はindex.htmlの読み込み順・SWのCORE・シェル名クエリとPWAテストを揃える。

- デイリービンゴは [docs/DAILY_BINGO.md](docs/DAILY_BINGO.md) を参照。4×4・10特典重複なし、JST日次1マス・NEW CARD当日追加抽選なし。カードと途中結果は端末内オーナー別、報酬はカードIDの不変receiptとwallet同時保存で二重付与を防ぐ。孵化は上限20、モジは3,000で切り捨てない。
- デイリーバトルは廃止（未受け取り賞金も含めて終了）。画面・投票・命名・受領は再導入しない。GASのDailyBattleScheduler.gsとDailyBattleEngine.gsは削除。2026-11-10にGAS削除・Firestore廃止ルール適用の完了報告を受領。通常hourlyBattleの毎分トリガーは維持。保存済みデータとreceiptは削除しない。手順は [docs/DAILY_BATTLE.md](docs/DAILY_BATTLE.md)。

- まず [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) の仕様・確認状況を読む。実装と依頼の差異は報告し、独断で仕様を変更しない。
- 最大10ターン方式は [docs/MATCH_V4.md](docs/MATCH_V4.md) を優先する。共通エンジン変更後は `node scripts/sync-gas-engine.cjs` と `--check` を行う。移行はプレビュー提示・対象確認後に実行し、ゲートで旧クライアントの書き込みを防ぐ。
- 吸血1・反射時の体当たり反動免除と、ミニゲームの吸血回復上限は [docs/SKILL_BALANCE.md](docs/SKILL_BALANCE.md)。GASのEngine.gs保存を確認してからフロントを公開する。過去ログ・個体・得点は移行しない。
- 💀5個以上でボチの最新仕様は [docs/FIVE_DEFEATS.md](docs/FIVE_DEFEATS.md)。DEFEAT_LIMIT=5、config/battleと新ログのdefeatLimit=5を揃える。既存activeの💀5〜9は次に💀を獲得するまで生存し、勝利・同点では退場させない。個数は切り捨てず、過去のボチは維持する。旧3/10個方式の新規保存を拒否する。
- スマホでのユーザー体験、軽さ、シンプルなファイル構成を優先する。依頼なしに大幅なリファクタリング、フレームワーク、ビルド工程を導入しない。
- 通常の修正は作業ブランチで行う。既存の変更を保護し、変更内容・実施した確認・未確認事項を提示する。クラウドの既存チェックアウトを使い、明示的な依頼なしに Git worktree を作らない。
- ユーザーの継続許可（2026-10-24）：今後の変更依頼は、内容に疑問がなければ実装・検証後、その依頼の範囲でpush・マージ・本番公開まで追加確認なしで進める。「公開して」の追加入力待ちで止めない。公開先の反映も確認して報告する。GASやルールの更新が伴う場合はフロントと整合する順序を守り、未完了の前提があれば解決してから公開する。
- 本番データの変更・アカウント作成は依頼された範囲に従う。検証にはローカルの模擬データを優先し、本番 Firebase への書き込みを混ぜない。
- 指定された確率、配当、BET、コスト、戦闘ルールを勝手に調整しない。MOJI SPIN の還元率に合わせた自動調整は禁止。確率・配当の正本は `MojiSpinEngine.CONFIG`。配当表もそこから生成する。
- MOJI SPINのANY BONUS・新配当は [docs/SLOT_V2.md](docs/SLOT_V2.md) を参照。旧version 1の保存済み・未送信スピンは元の配当で扱い、新しいANYを後付けしない。
- MOJI SPINの表示専用予告A〜Dは [docs/SLOT_CUES.md](docs/SLOT_CUES.md) を参照。演出の乱数・一時表示をゲーム抽選・配当・保存処理へ混ぜない。
- リストの4番目の📕ズカンは [docs/ZUKAN.md](docs/ZUKAN.md) を参照。本人の全保存個体から生成済み絵文字を判定し、一覧の200件制限や他人・NPC・未確定draftを混ぜない。
- 🔔お知らせは [docs/ANNOUNCEMENTS.md](docs/ANNOUNCEMENTS.md) を参照。本文・掲載日時・公開フラグをFirestoreで管理し、既読は端末内の日時1つだけ。自動で開かず、記事別/オーナー別の既読DBを書かない。初回は追加ルールの公開後にフロントを公開する。
- GASからのお知らせ手動投稿は `gas/Announcements.gs` のpostAnnouncement。本文のみを編集して実行し、既存firestore_接続でサーバーTimestampを設定する。新規トリガー・Web公開・ルール緩和は不要。本番へサンプル投稿を作らない。
- きょうのモジくじは [docs/DAILY_DRAW.md](docs/DAILY_DRAW.md) を参照。日本時間の日付・表示・抽選はフロントで行い、通常2枠は各孵化30%/モジ70%、レア1枠と配置する。未再生バトル・初回ヒントの後に表示し、日付ごとの不変receiptで選択特典1つだけを精算する。再生や再試行で再抽選・二重付与しない。
- 孵化ゲージは20ポイント満タン・1ポイント5%。生存マイエモジン6体以上はモジ・孵化共に新規生成不可。予約済みdraftは続行し、既存ポイント・個体は維持する。最新仕様は docs/DEVELOPMENT.md の生成節を参照。
- 自然回復は1分1モジ・上限3,000だが、既に3,000を超える残高を減らさない。スロット配当は3,000で切り捨てない。
- Firestore のウォレットトランザクション、操作ID・receiptによる二重精算防止、再試行、別端末同期、未送信操作・中断スピンの復帰を維持する。
- スロットはクリック時に全結果を一括抽選し、保存結果を演出する。演出中に再抽選しない。保存済み最終残高を演出途中に表示しない。中断結果を通常の次回SPINに回さない。
- 戦闘ルール変更時はフロントと GAS 双方の影響を確認する。GASのFirestore差し替え版は `gas/`。2026-10-19再共有の稼働GASはFirestore方式で照合済み。過去に添付されたSpreadsheet版を切り替え元と混同しない。UIだけの変更では GAS を変更しない。
- 同じオーナー同士の対戦禁止は [docs/NO_SAME_OWNER_BATTLES.md](docs/NO_SAME_OWNER_BATTLES.md)。全モードで共通のcanBattle/selectBattlePairを使い、NPC同士は維持する。相手なしは無課金・試合なし、旧ログ再生は維持。GASのCode.gs/Engine.gsとFirestoreルールを揃えてからフロントを公開する。
- iPhone の画面高さ・safe-area 調整を維持する。OSの「視差効果を減らす」が有効でもアニメーションを再生する。ダブルタップズーム・長押し選択を抑止する方針を維持する。
- PWA更新でプレイ・保存を中断させない。変更前に `sw.js`、`index.html` の更新処理、`EmojinCanReload` を確認する。SW自体の更新経路と通常のシェル更新経路を区別する。
- 最低限 `node --check app.js` と `node --check sw.js` を行い、変更範囲のロジック・ブラウザー操作を確認する。ブラウザーの模擬検証、実Firebase連携、iPhone実機確認を区別する。
- 画面の重なり、長い名前、孵化ゲージ、スロット演出の変更は実表示も確認する。関数単位のテストだけで見た目を保証しない。
