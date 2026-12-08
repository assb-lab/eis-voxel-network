# 電極の局所界面: interphase と電荷移動 — #76 Phase 1-2

上下の電極ごとの接触マスク（#42、[検証](contact-validation.md)）を保ったまま、接触部に interphase（分解層）と電荷移動の面積比インピーダンスを加えられるようにしました。この文書は、素子の定義、寸法の規約、巨視的な量への分け方、識別性の注意と検証を記録します。

## 素子

各列の接触部（patch、面積 A/nx）に、次の面積比インピーダンスを直列に加えます。

| 成分       | 面積比インピーダンス [Ω·m²]       | 1 列あたりの素子                                     |
| ---------- | --------------------------------- | ---------------------------------------------------- |
| interphase | `z_A = d_int/(σ_int + jωε₀ε_int)` | `R = d_int/(σ_int A/nx)`、`C = ε₀ε_int (A/nx)/d_int` |
| 電荷移動   | `z_A = 1/(1/r_ct + jω c_dl)`      | `R = r_ct/(A/nx)`、`C = c_dl·A/nx`                   |

- 上下の電極で独立に設定し、interphase と電荷移動も独立に on/off します。既定はどちらも off で、off のときは従来と同じ計算です（旧ファイルもそのまま読めます）。
- 接触部の枝は「SE の半 voxel + interphase + 電荷移動」の直列です。非接触の列は従来どおり gap 容量だけで、電荷移動は置きません。
- 「空隙の列にも残す」を選ぶと、剥離した後も分解層が残る場合として、非接触の列で interphase を gap と直列にします。この場合も電荷移動は置きません。
- σ_int = 0 の interphase は容量だけなので、直流を通しません。c_dl = 0 の電荷移動は抵抗だけです。
- 電荷移動を、セル全体に直列の CPE で代用しません。従来の Rs と電極 CPE（ブロッキング電極の一括素子）は別の機能として残します。電荷移動と電極 CPE を同時に使うと、同じ過程を二重に数えるおそれがあるので、パネルに注意を表示します。
- 電流の集中（constriction）は、接触マスクと局所の界面素子を含む網を解いた結果として現れます。調整用の抵抗を別に加えることはしません。

## 寸法の規約

- 試料内部の素子は、描いたグリッドを代表体積として `S = (L/H)(W·d/A)` 倍に換算します（L/H 段の直列、A/(W·d) 列の並列）。
- interphase・電荷移動・gap は、この換算の後に、各列の接触部 A/nx の物理単位で一度だけ加えます。L に比例せず、1/A に比例します。
- 試料内部のクラックは代表体積の各段に繰り返して現れ、クラックの分布を表します（[cracks.md](cracks.md)）。電極の界面層は電極に一枚だけある層として扱うので、この区別が「実寸」の規約にあたります。試料中に 1 本だけあるクラックを表す明示的なモードは、まだありません。
- 列の幅が A/nx と合わない旧形式の GB セルの構造では、従来どおり警告を表示します。

## 巨視的な量

界面層があるとき、DC 抵抗を次のように分けます。

- `R_total`: 界面層を含む試料全体（Rs・CPE を除く）
- `R_bulk`: 界面層と粒界の抵抗を除いた網（Void の迂回と接触マスクの constriction は含む）
- `R_GB`: 界面層を除いた網の抵抗 − R_bulk
- `R_iface`: R_total − 界面層を除いた網の抵抗

このため `R_total = R_bulk + R_GB + R_iface` です。R_iface は電流の再分配を含みます。一様な全面接触では `Σ r_A/A`（上下それぞれの d_int/σ_int + r_ct の和を A で割った値）に一致します。部分接触では、Thomson の原理により少なくとも `r_A/A_接触` 以上になります。接触部が電流を均すぶん、試料側の電流は自分にとって最適な分布から外れるためです。界面層を先に除き、次に粒界を除く順序の分け方で、ほかの順序や相互作用を含む分離（#76 Phase 2）とは区別します。

どの値も、抵抗を持つ素子の容量を開放した DC 解です。r_ct·c_dl が大きく緩和周波数が非常に低い界面でも、R_iface は DC の極限（一様な全面接触なら r_ct/A）になります。

見かけの σ_total は界面層を含み、σ_bulk と σ_GB は含みません。DRT の「試料」モードも界面層を含み、一括の Rs と CPE だけを除きます。

## 識別性の注意

- interphase は d_int/σ_int と ε_int/d_int だけで決まります。(d, σ, ε) を同じ倍率で変えてもスペクトルは変わらないので、まず面積比の `r_A = d/σ` と `c_A = ε₀ε/d` を見ます（パネルに表示します）。
- 電荷移動と interphase の時定数が近いと、両者は区別できません。接触面積が未知のときは、接触率と局所の r_A が相関します。
- gap・interphase・電荷移動は物理単位の素子なので、(L, A) を L/A 一定で動かす不変性を壊します。フィット前の非識別性の警告からも外します。
- この段階では界面層の値は固定入力で、フィットしません（#76 Phase 2 で扱います）。

## 保存・操作

- プロジェクトファイルでは、タブの `electrodes.top` / `electrodes.bottom` に `interphase: { thickness, sigma, eps }`、`chargeTransfer: { r, c }`、`interphaseUnderGap` を SI で保存します。値が不正なファイルは読込時に「Invalid electrode contacts」とします。
- 次の圧力タブへの引き継ぎ・複製・「前のタブからコピー」で写し、変更するとフィット結果を無効にします。
- 画面では「電極の接触と界面空隙」パネルで、上下ごとに d（nm）・σ（S/m）・ε_r、r_ct（Ω cm²）・c_dl（µF cm⁻²）を入力します。
- モデルの解説には素子表（1 列あたり、物理単位）を、メトリクスには R_iface を出します。サマリーには R_iface 列と CSV の各値を、CLI の sweep CSV には `rInterface_Ohm` を出します。
- WebMCP では `set_electrode_interface` で設定します。

## 検証

`packages/core/tests/interface.test.ts` で次を確認しています。

- 一様な全面接触で `Z = Z_bulk + Σ (z_int + z_ct)/A`（上下それぞれ、0.01 Hz–10 MHz の実部・虚部）
- R_iface が `Σ r_A/A` に一致し、R_bulk が変わらないこと
- 緩和周波数が 10⁻⁷ Hz より低い電荷移動やバルクでも、DC 抵抗が極限値になること
- 各成分を独立に、片側だけ劣化させた場合、粒界のある格子で R_GB が変わらないこと
- 全面 gap では電荷移動が効かないこと、「空隙の列にも残す」interphase が gap と直列になること
- 部分接触: r_ct が大きい極限で `r_ct/(A/2)`、一般には Thomson の下限以上になること、全面接触より抵抗が大きいこと
- 受動性（Re Z ≥ 0）
- 界面項が L に依存せず 1/A に比例すること、(d, σ, ε) の同倍率で不変なこと
- 絶縁の interphase で直流がなくなること、c_dl = 0 で抵抗になること
- (L, A) の不変性を壊すこと、入力の検証・リサイズ・除去、モデルの解説の素子値

## English summary

Each electrode keeps its contact mask. Its contact patches (area A/nx per column) can carry an interphase, `z_A = d/(σ + jωε₀ε_r)`, and charge transfer, `z_A = 1/(1/r_ct + jωc_dl)` [Ω·m²]. They are set independently per electrode and are off by default. Gap columns keep only the gap capacitor; optionally the interphase stays under them, in series with the gap.

The layers are added once, in physical units, after the grid has been scaled to the sample. So they go as 1/A and not with L, unlike internal elements (and cracks), which recur in each of the L/H stacked volumes. Charge transfer does not replace the lumped electrode CPE, and using both shows a double-counting warning.

`R_total = R_bulk + R_GB + R_iface`. All are DC solutions with the capacitors of resistive elements open, so slow relaxations reach their DC limit. R_bulk and R_GB are taken from the network without the layers, and R_iface includes the current redistribution: it equals `Σ r_A/A` for uniform full contact and is at least `r_A/A_contact` otherwise (Thomson). Only `d/σ` and `ε/d` of the interphase matter, and the layers break the (L, A) invariance. The values are fixed inputs in this phase; fitting comes with #76 Phase 2.
