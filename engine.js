/**
* 台灣 16 張麻將核心與多人點對點加密引擎
*/
const SUIT_ORDER = { wan: 1, tong: 2, tiao: 3, honor: 4, flower: 5 };
const HONOR_NAMES = ["東", "南", "西", "北", "中", "發", "白"];
const FLOWER_NAMES = ["春", "夏", "秋", "冬", "梅", "蘭", "竹", "菊"];
const NUM_CN = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
const ROOM_PREFIX = "TWMJ16-";
class TaiwanMahjong16App {
 constructor() {
   this.mode = "solo";
   this.mySeat = 0;
   this.myName = "玩家1";
   this.roomCode = "";
   this.peer = null;
   this.connections = [];
   this.hostConn = null;
   this.seatsInfo = [];
   this.deck = [];
   this.players = [];
   this.river = [];
   this.turn = 0;
   this.selectedIndex = null;
   this.justDrawn = false;
   this.isKongDraw = false;
   this.gameOver = false;
   this.isDrawGame = false;
   this.pendingClaims = {};
   this.lastDiscardInfo = null;
   this.selfKongOptions = [];
   this.initEvents();
   this.checkUrlInvite();
   this.checkOrientation();
 }
 checkUrlInvite() {
   const inviteCode = new URLSearchParams(window.location.search).get("room");
   if (inviteCode) document.getElementById("room-code-input").value = inviteCode.toUpperCase();
 }
 setLobbyError(msg) {
   document.getElementById("lobby-error").textContent = msg;
 }
 generateRoomCode() {
   const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
   const arr = new Uint32Array(6);
   window.crypto.getRandomValues(arr);
   return Array.from(arr, n => chars[n % chars.length]).join("");
 }
 createMultiRoom() {
   const nameInput = document.getElementById("player-name-input").value.trim();
   this.myName = nameInput || "房主";
   this.setLobbyError("⏳ 正在向加密配對伺服器申請房號，請稍候...");
   if (typeof Peer === "undefined") {
     this.setLobbyError("❌ 瀏覽器擋住了連線元件（PeerJS 未載入），請確認網路連線正常。");
     return;
   }
   if (this.peer) this.peer.destroy();
   this.roomCode = this.generateRoomCode();
   this.peer = new Peer(ROOM_PREFIX + this.roomCode, {
     debug: 2,
     config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }] }
   });
   const timeoutTimer = setTimeout(() => {
     if (this.mode !== "host") {
       this.setLobbyError("⚠️ 配對伺服器回應超時（可能被防毒軟體、公司/飯店 Wi-Fi 或本機檔案限制阻擋）。");
     }
   }, 8000);
   this.peer.on("open", () => {
     clearTimeout(timeoutTimer);
     this.mode = "host";
     this.mySeat = 0;
     this.connections = [];
     this.seatsInfo = [
       { seat: 0, name: this.myName, connected: true },
       { seat: 1, name: "等待加入...", connected: false },
       { seat: 2, name: "等待加入...", connected: false },
       { seat: 3, name: "等待加入...", connected: false }
     ];
     this.setLobbyError("");
     document.getElementById("lobby-step-select").classList.add("hidden");
     document.getElementById("lobby-step-waiting").classList.remove("hidden");
     document.getElementById("display-room-code").textContent = this.roomCode;
     document.getElementById("btn-start-multi").classList.remove("hidden");
     this.updateWaitingUI();
   });
   this.peer.on("connection", (conn) => {
     if (this.connections.length >= 3) {
       conn.on("open", () => {
         conn.send({ type: "ERROR", message: "房間已滿（4人）" });
         setTimeout(() => conn.close(), 300);
       });
       return;
     }
     conn.on("data", (data) => this.handleHostReceiveData(conn, data));
     conn.on("close", () => this.handleClientDisconnect(conn));
   });
     this.peer.on("error", (err) => {
     clearTimeout(timeoutTimer);
     if (err.type === "network" || err.type === "disconnected") {
       this.setLobbyError("⚠️ 網路短暫波動，正在自動重新連線...");
       if (this.peer && !this.peer.destroyed) this.peer.reconnect();
     } else {
       this.setLobbyError(`❌ 建立失敗（錯誤代碼：${err.type}），請重新點擊一次按鈕試試。`);
     }
   });
 }
 joinMultiRoom() {
   const nameInput = document.getElementById("player-name-input").value.trim();
   const codeInput = document.getElementById("room-code-input").value.trim().toUpperCase();
   if (!codeInput || codeInput.length < 4) {
     this.setLobbyError("請輸入正確的 6 碼房間號碼");
     return;
   }
   this.myName = nameInput || "旅伴";
   this.roomCode = codeInput;
   this.setLobbyError("⏳ 正在加密連線至房主...");
   if (typeof Peer === "undefined") {
     this.setLobbyError("❌ 無法載入點對點連線模組，請確認網路連線正常。");
     return;
   }
   if (this.peer) this.peer.destroy();
   this.peer = new Peer({
     debug: 2,
     config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }] }
   });
   this.peer.on("open", () => {
     this.mode = "client";
     const conn = this.peer.connect(ROOM_PREFIX + this.roomCode, { reliable: true });
     this.hostConn = conn;
     conn.on("open", () => conn.send({ type: "JOIN", name: this.myName }));
     conn.on("data", (data) => this.handleClientReceiveData(data));
     conn.on("close", () => {
       alert("與房主的連線已中斷");
       this.backToLobby();
     });
   });
   this.peer.on("error", () => {
     this.setLobbyError("❌ 找不到此房號，請確認房號是否輸入正確或房主是否已開房。");
   });
 }
 handleHostReceiveData(conn, data) {
   if (data.type === "JOIN") {
     const emptySlot = this.seatsInfo.find(s => !s.connected && s.seat !== 0);
     if (!emptySlot) return;
     emptySlot.name = data.name || `玩家${emptySlot.seat + 1}`;
     emptySlot.connected = true;
     this.connections.push({ conn, seat: emptySlot.seat, name: emptySlot.name });
     conn.send({ type: "WELCOME", seat: emptySlot.seat, roomCode: this.roomCode });
     this.broadcastSeats();
     this.updateWaitingUI();
   } else if (data.type === "ACTION") {
     const sender = this.connections.find(c => c.conn === conn);
     if (sender) this.processPlayerAction(sender.seat, data.action, data.payload);
   }
 }
 handleClientDisconnect(conn) {
   const idx = this.connections.findIndex(c => c.conn === conn);
   if (idx !== -1) {
     const seat = this.connections[idx].seat;
     this.connections.splice(idx, 1);
     this.seatsInfo[seat].name = "已離線";
     this.seatsInfo[seat].connected = false;
     this.broadcastSeats();
     this.updateWaitingUI();
   }
 }
 broadcastSeats() {
   this.connections.forEach(({ conn }) => conn.send({ type: "SEATS_UPDATE", seats: this.seatsInfo }));
 }
 updateWaitingUI() {
   const list = document.getElementById("seat-list");
   const windLabels = ["東（房主/莊家）", "南（下家）", "西（對家）", "北（上家）"];
   list.innerHTML = "";
   this.seatsInfo.forEach((s, i) => {
     const li = document.createElement("li");
     li.innerHTML = `<span>${windLabels[i]}：<strong>${s.name}</strong></span><span>${s.connected ? "✅ 已連線" : "⏳ 等待中"}</span>`;
     list.appendChild(li);
   });
   const connectedCount = this.seatsInfo.filter(s => s.connected).length;
   const startBtn = document.getElementById("btn-start-multi");
   if (this.mode === "host") {
     startBtn.disabled = connectedCount < 4;
     document.getElementById("waiting-status").textContent =
       connectedCount < 4 ? `目前 ${connectedCount} / 4 人，請將房號分享給旅伴...` : "🎉 4 人已全部到齊！房主可按下方按鈕開局";
   }
 }
handleClientReceiveData(data) {
   if (data.type === "ERROR") {
     this.setLobbyError(data.message);
   } else if (data.type === "WELCOME") {
     this.mySeat = data.seat;
     this.setLobbyError("");
     document.getElementById("lobby-step-select").classList.add("hidden");
     document.getElementById("lobby-step-waiting").classList.remove("hidden");
     document.getElementById("display-room-code").textContent = data.roomCode;
     document.getElementById("waiting-status").textContent = "已進入房間，等待房主按開始發牌...";
   } else if (data.type === "SEATS_UPDATE") {
     this.seatsInfo = data.seats;
     this.updateWaitingUI();
   } else if (data.type === "STATE_SYNC") {
     document.getElementById("lobby-overlay").classList.add("hidden");
     this.applySanitizedState(data.state);
   }
 }
 copyInviteText() {
   const url = new URL(window.location.href);
   url.searchParams.set("room", this.roomCode);
   const shareMsg = `🀄 來打台灣 16 張麻將！\n房號：【${this.roomCode}】\n點網址直接加入：${url.toString()}`;
   if (navigator.clipboard && navigator.clipboard.writeText) {
     navigator.clipboard.writeText(shareMsg).then(() => {
       const btn = document.getElementById("btn-copy-invite");
       btn.textContent = "✅ 已複製邀請訊息！";
       setTimeout(() => { btn.textContent = "📋 複製邀請訊息"; }, 2500);
     });
   } else {
     prompt("請複製以下邀請訊息傳給旅伴：", shareMsg);
   }
 }
 startSoloMode() {
   this.mode = "solo";
   this.mySeat = 0;
   const nameInput = document.getElementById("player-name-input").value.trim();
   this.myName = nameInput || "你（莊家）";
   this.seatsInfo = [
     { seat: 0, name: this.myName, connected: true },
     { seat: 1, name: "下家 (電腦)", connected: true },
     { seat: 2, name: "對家 (電腦)", connected: true },
     { seat: 3, name: "上家 (電腦)", connected: true }
   ];
   document.getElementById("lobby-overlay").classList.add("hidden");
   this.startNewGame();
 }
 backToLobby() {
   if (this.peer) {
     this.peer.destroy();
     this.peer = null;
   }
   this.connections = [];
   this.hostConn = null;
   document.getElementById("lobby-step-waiting").classList.add("hidden");
   document.getElementById("lobby-step-select").classList.remove("hidden");
   document.getElementById("btn-start-multi").classList.add("hidden");
   document.getElementById("lobby-overlay").classList.remove("hidden");
   this.setLobbyError("");
 }
 buildDeck() {
   const tiles = [];
   let uid = 0;
   for (const suit of ["wan", "tong", "tiao"]) {
     for (let val = 1; val <= 9; val++) {
       for (let c = 0; c < 4; c++) tiles.push({ id: uid++, suit, val, code: `${suit}_${val}` });
     }
   }
   for (let val = 1; val <= 7; val++) {
     for (let c = 0; c < 4; c++) tiles.push({ id: uid++, suit: "honor", val, code: `honor_${val}` });
   }
   for (let val = 1; val <= 8; val++) {
     tiles.push({ id: uid++, suit: "flower", val, code: `flower_${val}` });
   }
   for (let i = tiles.length - 1; i > 0; i--) {
     const j = Math.floor(Math.random() * (i + 1));
     [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
   }
   return tiles;
 }
 startNewGame() {
   if (this.mode === "client") {
     this.hostConn?.send({ type: "ACTION", action: "RESTART" });
     return;
   }
   document.getElementById("lobby-overlay").classList.add("hidden");
   this.deck = this.buildDeck();
   this.river = [];
   this.turn = 0;
   this.selectedIndex = null;
   this.justDrawn = true;
   this.isKongDraw = false;
   this.gameOver = false;
   this.isDrawGame = false;
   this.pendingClaims = {};
   this.lastDiscardInfo = null;
   this.players = Array.from({ length: 4 }, (_, idx) => ({
     id: idx,
     name: this.seatsInfo[idx]?.name || `玩家${idx + 1}`,
     hand: [],
     melds: [],
     flowers: [],
     statusMsg: ""
   }));
   for (let i = 0; i < 16; i++) {
     for (let p = 0; p < 4; p++) this.players[p].hand.push(this.deck.pop());
   }
   this.players[0].hand.push(this.deck.pop());
   for (let p = 0; p < 4; p++) {
     this.replaceFlowers(p);
     this.sortHand(p);
   }
   this.players[0].statusMsg = "輪到你（莊家）出牌";
   for (let p = 1; p < 4; p++) this.players[p].statusMsg = `等待 ${this.players[0].name} 出牌...`;
   this.syncAllViews();
 }
 replaceFlowers(playerIdx) {
   const player = this.players[playerIdx];
   let hasFlower = true;
   while (hasFlower && this.deck.length > 16) {
     hasFlower = false;
     for (let i = player.hand.length - 1; i >= 0; i--) {
       if (player.hand[i].suit === "flower") {
         const [flowerTile] = player.hand.splice(i, 1);
         player.flowers.push(flowerTile);
         if (this.deck.length > 16) {
           player.hand.push(this.deck.pop());
           hasFlower = true;
         }
       }
     }
   }
 }
 checkIronEightDraw() {
   if (this.deck.length <= 16 && !this.gameOver) {
     this.gameOver = true;
     this.isDrawGame = true;
     for (let p = 0; p < 4; p++) {
       this.sortHand(p);
       this.players[p].statusMsg = "流局！牌山已摸至最後 16 張（鐵八墩），四家攤牌！";
     }
     this.syncAllViews();
     return true;
   }
   return false;
 }
 sortHand(playerIdx) {
   this.players[playerIdx].hand.sort((a, b) =>
     SUIT_ORDER[a.suit] !== SUIT_ORDER[b.suit] ? SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit] : a.val - b.val
   );
 }
 canHu(handTiles) {
   if (handTiles.length % 3 !== 2) return false;
   const counts = {};
   for (const t of handTiles) counts[t.code] = (counts[t.code] || 0) + 1;
   for (const pairCode of Object.keys(counts).sort()) {
     if (counts[pairCode] >= 2) {
       const temp = { ...counts };
       temp[pairCode] -= 2;
       if (this.checkMelds(temp)) return true;
     }
   }
   return false;
 }
 checkMelds(counts) {
   const remaining = Object.keys(counts).filter(k => counts[k] > 0);
   if (remaining.length === 0) return true;
   remaining.sort((a, b) => {
     const [s1, v1] = a.split("_");
     const [s2, v2] = b.split("_");
     if (SUIT_ORDER[s1] !== SUIT_ORDER[s2]) return SUIT_ORDER[s1] - SUIT_ORDER[s2];
     return parseInt(v1, 10) - parseInt(v2, 10);
   });
   const firstCode = remaining[0];
   if (counts[firstCode] >= 3) {
     counts[firstCode] -= 3;
     if (this.checkMelds(counts)) return true;
     counts[firstCode] += 3;
   }
   const [suit, valStr] = firstCode.split("_");
   const val = parseInt(valStr, 10);
   if (["wan", "tong", "tiao"].includes(suit) && val <= 7) {
     const c2 = `${suit}_${val + 1}`, c3 = `${suit}_${val + 2}`;
     if (counts[c2] > 0 && counts[c3] > 0) {
       counts[firstCode]--; counts[c2]--; counts[c3]--;
       if (this.checkMelds(counts)) return true;
       counts[firstCode]++; counts[c2]++; counts[c3]++;
     }
   }
   return false;
 }
getChiCombinations(hand, tile) {

    if (!["wan", "tong", "tiao"].includes(tile.suit)) return [];

    const v = tile.val, s = tile.suit;

    const has = (val) => hand.find(t => t.suit === s && t.val === val);

    const combos = [];

    if (v >= 3 && has(v - 2) && has(v - 1)) combos.push([has(v - 2), has(v - 1), tile]);

    if (v >= 2 && v <= 8 && has(v - 1) && has(v + 1)) combos.push([has(v - 1), tile, has(v + 1)]);

    if (v <= 7 && has(v + 1) && has(v + 2)) combos.push([tile, has(v + 1), has(v + 2)]);

    return combos;

  }

  getSelfKongOptions(seat) {

    const p = this.players[seat];

    if (this.deck.length <= 16) return [];

    const opts = [], counts = {};

    for (const t of p.hand) counts[t.code] = (counts[t.code] || 0) + 1;

    for (const [code, cnt] of Object.entries(counts)) {

      if (cnt === 4) opts.push({ type: "concealed", code, tile: p.hand.find(t => t.code === code) });

    }

    for (const meld of p.melds) {

      if (meld.type === "pong" && counts[meld.tiles[0].code] >= 1) {

        const code = meld.tiles[0].code;

        opts.push({ type: "add", code, tile: p.hand.find(t => t.code === code), meld });

      }

    }

    return opts;

  }

  processPlayerAction(seat, action, payload = {}) {

    if (action === "RESTART" && this.mode === "host") { this.startNewGame(); return; }

    if (this.gameOver) return;

    if (action === "DISCARD") {

      if (this.turn !== seat || Object.keys(this.pendingClaims).length > 0) return;

      if (payload.index >= 0 && payload.index < this.players[seat].hand.length) {

        this.executeDiscard(seat, payload.index);

      }

    } else if (action === "SELF_KONG") {

      if (this.turn === seat && Object.keys(this.pendingClaims).length === 0) this.executeSelfKong(seat);

    } else if (action === "SELF_HU") {

      if (this.turn === seat && this.canHu(this.players[seat].hand)) this.executeWin(seat, null);

    } else if (["CLAIM_HU", "CLAIM_KONG", "CLAIM_PONG", "CLAIM_CHI", "PASS"].includes(action)) {

      if (!this.pendingClaims[seat]) return;

      this.pendingClaims[seat].decided = true;

      this.pendingClaims[seat].chosenAction = action;

      this.pendingClaims[seat].chiCombo = payload.chiCombo || null;

      this.resolvePendingClaims();

    }

  }

  executeDiscard(seat, handIndex) {

    const player = this.players[seat];

    const [tile] = player.hand.splice(handIndex, 1);

    this.river.push({ tile, from: seat });

    this.lastDiscardInfo = { tile, from: seat };

    this.justDrawn = false;

    this.isKongDraw = false;

    this.sortHand(seat);

    this.pendingClaims = {};

    for (let offset = 1; offset <= 3; offset++) {

      const targetSeat = (seat + offset) % 4;

      if (this.mode === "solo" && targetSeat !== 0) continue;

      const targetHand = this.players[targetSeat].hand;

      const canHu = this.canHu([...targetHand, tile]);

      const sameCnt = targetHand.filter(t => t.code === tile.code).length;

      const canKong = sameCnt === 3 && this.deck.length > 16;

      const canPong = sameCnt >= 2;

      const chiCombos = offset === 1 ? this.getChiCombinations(targetHand, tile) : [];

      const canChi = chiCombos.length > 0;

      if (canHu || canKong || canPong || canChi) {

        this.pendingClaims[targetSeat] = { canHu, canKong, canPong, canChi, chiCombos, decided: false, chosenAction: null, chiCombo: null };

        this.players[targetSeat].statusMsg = `${player.name} 打出了「${this.formatTileText(tile)}」，請選擇動作！`;

      } else {

        this.players[targetSeat].statusMsg = `${player.name} 打出了「${this.formatTileText(tile)}」`;

      }

    }

    this.players[seat].statusMsg = `你打出了「${this.formatTileText(tile)}」`;

    if (Object.keys(this.pendingClaims).length > 0) {

      this.syncAllViews();

      return;

    }

    this.advanceTurn((seat + 1) % 4, false);

  }

  resolvePendingClaims() {

    const entries = Object.entries(this.pendingClaims);

    if (entries.some(([, c]) => c.canHu && !c.decided)) { this.syncAllViews(); return; }

    for (let offset = 1; offset <= 3; offset++) {

      const s = (this.lastDiscardInfo.from + offset) % 4;

      if (this.pendingClaims[s]?.chosenAction === "CLAIM_HU") {

        const winTile = this.lastDiscardInfo.tile;

        this.river.pop();

        this.players[s].hand.push(winTile);

        this.pendingClaims = {};

        this.executeWin(s, this.lastDiscardInfo.from);

        return;

      }

    }

    if (entries.some(([, c]) => (c.canPong || c.canKong) && !c.decided)) { this.syncAllViews(); return; }

    for (let offset = 1; offset <= 3; offset++) {

      const s = (this.lastDiscardInfo.from + offset) % 4;

      const act = this.pendingClaims[s]?.chosenAction;

      if (act === "CLAIM_KONG" || act === "CLAIM_PONG") {

        const tile = this.lastDiscardInfo.tile;

        this.river.pop();

        const needCnt = act === "CLAIM_KONG" ? 3 : 2;

        const matched = [], hand = this.players[s].hand;

        for (let i = hand.length - 1; i >= 0 && matched.length < needCnt; i--) {

          if (hand[i].code === tile.code) matched.push(hand.splice(i, 1)[0]);

        }

        this.players[s].melds.push({ type: act === "CLAIM_KONG" ? "kong" : "pong", tiles: [...matched, tile], concealed: false });

        this.pendingClaims = {};

        this.turn = s;

        this.justDrawn = false;

        if (act === "CLAIM_KONG") {

          this.advanceTurn(s, true);

        } else {

          this.players[s].statusMsg = "碰牌成功！請打出一張手牌";

          for (let p = 0; p < 4; p++) if (p !== s) this.players[p].statusMsg = `${this.players[s].name} 碰牌，等待出牌...`;

          this.syncAllViews();

        }

        return;

      }

    }

    if (entries.some(([, c]) => c.canChi && !c.decided)) { this.syncAllViews(); return; }

    const nextSeat = (this.lastDiscardInfo.from + 1) % 4;

    if (this.pendingClaims[nextSeat]?.chosenAction === "CLAIM_CHI") {

      const combo = this.pendingClaims[nextSeat].chiCombo;

      const claimedTile = this.lastDiscardInfo.tile;

      this.river.pop();

      const hand = this.players[nextSeat].hand;

      for (const t of combo) {

        if (t.id !== claimedTile.id) {

          const idx = hand.findIndex(h => h.id === t.id);

          if (idx !== -1) hand.splice(idx, 1);

        }

      }

      this.players[nextSeat].melds.push({ type: "chi", tiles: combo });

      this.pendingClaims = {};

      this.turn = nextSeat;

      this.justDrawn = false;

      this.sortHand(nextSeat);

      this.players[nextSeat].statusMsg = "吃牌成功！請打出一張手牌";

      for (let p = 0; p < 4; p++) if (p !== nextSeat) this.players[p].statusMsg = `${this.players[nextSeat].name} 吃牌，等待出牌...`;

      this.syncAllViews();

      return;

    }

    const nextToDraw = (this.lastDiscardInfo.from + 1) % 4;

    this.pendingClaims = {};

    this.advanceTurn(nextToDraw, false);

  }
 executeSelfKong(seat) {
   const opts = this.getSelfKongOptions(seat);
   if (opts.length === 0) return;
   const opt = opts[0], p = this.players[seat];
   if (opt.type === "concealed") {
     const removed = [];
     for (let i = p.hand.length - 1; i >= 0 && removed.length < 4; i--) {
       if (p.hand[i].code === opt.code) removed.push(p.hand.splice(i, 1)[0]);
     }
     p.melds.push({ type: "kong", tiles: removed, concealed: true });
   } else {
     const idx = p.hand.findIndex(t => t.code === opt.code);
     if (idx !== -1) {
       opt.meld.type = "kong";
       opt.meld.tiles.push(p.hand.splice(idx, 1)[0]);
     }
   }
   this.advanceTurn(seat, true);
 }
 executeWin(winnerSeat, fromSeat) {
   this.gameOver = true;
   this.isDrawGame = false;
   for (let p = 0; p < 4; p++) this.sortHand(p);
   const winnerName = this.players[winnerSeat].name;
   const winDesc = fromSeat === null
     ? (this.isKongDraw ? `${winnerName} 槓上自摸胡牌！` : `${winnerName} 自摸胡牌！`)
     : `${winnerName} 胡牌（${this.players[fromSeat].name}放槍）！`;
   for (let p = 0; p < 4; p++) this.players[p].statusMsg = `🎉 ${winDesc}（四家攤牌結算）`;
   this.syncAllViews();
 }
 advanceTurn(nextSeat, isKongDraw) {
   if (this.gameOver || this.checkIronEightDraw()) return;
   this.turn = nextSeat;
   this.isKongDraw = isKongDraw;
   const player = this.players[nextSeat];
   player.hand.push(this.deck.pop());
   this.replaceFlowers(nextSeat);
   if (this.checkIronEightDraw()) return;
   this.justDrawn = true;
   player.statusMsg = isKongDraw ? "槓牌補牌完成，請出牌" : "輪到你摸牌與出牌";
   for (let p = 0; p < 4; p++) if (p !== nextSeat) this.players[p].statusMsg = `輪到 ${player.name} 出牌...`;
   this.syncAllViews();
   if (this.mode === "solo" && nextSeat !== 0) {
     setTimeout(() => {
       if (this.gameOver || this.turn !== nextSeat) return;
       this.sortHand(nextSeat);
       this.executeDiscard(nextSeat, Math.floor(Math.random() * player.hand.length));
     }, 550);
   }
 }
 buildSanitizedStateForSeat(targetSeat) {
   return {
     roomCode: this.roomCode,
     deckCount: this.deck.length,
     river: this.river,
     turn: this.turn,
     justDrawn: this.justDrawn && this.turn === targetSeat,
     isKongDraw: this.isKongDraw,
     gameOver: this.gameOver,
     isDrawGame: this.isDrawGame,
     statusMsg: this.players[targetSeat].statusMsg,
     myClaim: this.pendingClaims[targetSeat] && !this.pendingClaims[targetSeat].decided ? this.pendingClaims[targetSeat] : null,
     mySelfKong: (this.turn === targetSeat && Object.keys(this.pendingClaims).length === 0) ? this.getSelfKongOptions(targetSeat) : [],
     myCanSelfHu: (this.turn === targetSeat && Object.keys(this.pendingClaims).length === 0 && !this.gameOver) ? this.canHu(this.players[targetSeat].hand) : false,
     players: this.players.map((p, idx) => ({
       id: p.id, name: p.name, flowers: p.flowers, melds: p.melds, handCount: p.hand.length,
       hand: (idx === targetSeat || this.gameOver) ? p.hand : []
     }))
   };
 }
 syncAllViews() {
   this.applySanitizedState(this.buildSanitizedStateForSeat(this.mySeat));
   if (this.mode === "host") {
     this.connections.forEach(({ conn, seat }) => conn.send({ type: "STATE_SYNC", state: this.buildSanitizedStateForSeat(seat) }));
   }
 }
 applySanitizedState(state) {
   this.viewState = state;
   document.getElementById("deck-count").textContent = `剩餘牌山：${state.deckCount} 張`;
   document.getElementById("status-banner").textContent = state.statusMsg;
   const roomTag = document.getElementById("room-tag");
   if (state.roomCode) {
     roomTag.textContent = `房號: ${state.roomCode}`;
     roomTag.classList.remove("hidden");
   } else {
     roomTag.classList.add("hidden");
   }
   [{ rel: 0, prefix: "self" }, { rel: 1, prefix: "right" }, { rel: 2, prefix: "top" }, { rel: 3, prefix: "left" }].forEach(({ rel, prefix }) => {
     const actualSeat = (this.mySeat + rel) % 4;
     const p = state.players[actualSeat];
     document.getElementById(`${prefix}-name`).textContent = `${p.name} [${["東", "南", "西", "北"][actualSeat]}]`;
     document.getElementById(`${prefix}-flower`).textContent = `花: ${p.flowers.length}`;
     if (rel !== 0) {
       const container = document.getElementById(`${prefix}-hand`);
       container.innerHTML = "";
       if (state.gameOver && p.hand.length > 0 && prefix === "top") {
         p.hand.forEach(t => container.appendChild(this.createTileElement(t, true)));
       } else if (prefix === "top") {
         for (let i = 0; i < p.handCount; i++) {
           const back = document.createElement("div");
           back.className = "hidden-tile";
           container.appendChild(back);
         }
       } else {
         container.textContent = state.gameOver && p.hand.length > 0 ? p.hand.map(t => this.formatTileText(t)).join(" ") : `手牌 ${p.handCount} 張`;
       }
     }
   });
   const riverEl = document.getElementById("discard-river");
   riverEl.innerHTML = "";
   state.river.forEach(item => riverEl.appendChild(this.createTileElement(item.tile, true)));
   riverEl.scrollTop = riverEl.scrollHeight;
   const self = state.players[this.mySeat];
   const meldsEl = document.getElementById("self-melds");
   meldsEl.innerHTML = "";
   if (self.flowers.length > 0) {
     const fGroup = document.createElement("div");
     fGroup.className = "meld-group";
     self.flowers.forEach(f => fGroup.appendChild(this.createTileElement(f, true)));
     meldsEl.appendChild(fGroup);
   }
   self.melds.forEach(m => {
     const mGroup = document.createElement("div");
     mGroup.className = `meld-group ${m.concealed ? "concealed" : ""}`;
     m.tiles.forEach(t => mGroup.appendChild(this.createTileElement(t, true)));
     meldsEl.appendChild(mGroup);
   });
   const selfHandEl = document.getElementById("self-hand");
   selfHandEl.innerHTML = "";
   self.hand.forEach((tile, idx) => {
     const tileEl = this.createTileElement(tile, false);
     if (idx === this.selectedIndex) tileEl.classList.add("selected");
     if (state.justDrawn && idx === self.hand.length - 1 && !state.gameOver) tileEl.classList.add("drawn-gap");
     tileEl.addEventListener("click", () => this.onSelectTile(idx));
     selfHandEl.appendChild(tileEl);
   });
   this.updateActionButtons(state);
 }
 updateActionButtons(state) {
   const huBtn = document.getElementById("btn-hu");
   const kongBtn = document.getElementById("btn-kong");
   const pongBtn = document.getElementById("btn-pong");
   const chiBtn = document.getElementById("btn-chi");
   const passBtn = document.getElementById("btn-pass");
   const discardBtn = document.getElementById("btn-discard");
   const chiBar = document.getElementById("chi-options-bar");
   [huBtn, kongBtn, pongBtn, chiBtn, passBtn, chiBar].forEach(el => el.classList.add("hidden"));
   const isMyTurn = state.turn === this.mySeat && !state.gameOver && !state.myClaim;
   discardBtn.disabled = !(isMyTurn && this.selectedIndex !== null);
   if (isMyTurn) {
     if (state.myCanSelfHu) {
       huBtn.textContent = state.isKongDraw ? "槓上自摸胡牌！" : "自摸胡牌！";
       huBtn.classList.remove("hidden");
     }
     if (state.mySelfKong.length > 0) {
       const opt = state.mySelfKong[0];
       kongBtn.textContent = `${opt.type === "concealed" ? "暗槓" : "加槓"} (${this.formatTileText(opt.tile)})`;
       kongBtn.classList.remove("hidden");
     }
   }
   if (state.myClaim && !state.gameOver) {
     if (state.myClaim.canHu) { huBtn.textContent = "胡牌！"; huBtn.classList.remove("hidden"); }
     if (state.myClaim.canKong) { kongBtn.textContent = "明槓"; kongBtn.classList.remove("hidden"); }
     if (state.myClaim.canPong) pongBtn.classList.remove("hidden");
     if (state.myClaim.canChi) chiBtn.classList.remove("hidden");
     passBtn.classList.remove("hidden");
   }
 }
 sendActionToEngine(action, payload = {}) {
   if (this.mode === "client") this.hostConn?.send({ type: "ACTION", action, payload });
   else this.processPlayerAction(this.mySeat, action, payload);
 }
 onSelectTile(index) {
   const state = this.viewState;
   if (!state || state.gameOver || state.turn !== this.mySeat || state.myClaim) return;
   if (this.selectedIndex === index) {
     this.selectedIndex = null;
     this.sendActionToEngine("DISCARD", { index });
   } else {
     this.selectedIndex = index;
     this.applySanitizedState(state);
   }
 }
 onClickChi() {
   const claim = this.viewState?.myClaim;
   if (!claim?.canChi) return;
   if (claim.chiCombos.length === 1) {
     this.sendActionToEngine("CLAIM_CHI", { chiCombo: claim.chiCombos[0] });
   } else {
     const bar = document.getElementById("chi-options-bar");
     bar.innerHTML = "";
     bar.classList.remove("hidden");
     claim.chiCombos.forEach(combo => {
       const btn = document.createElement("button");
       btn.className = "chi-choice-btn";
       combo.forEach(t => btn.appendChild(this.createTileElement(t, true)));
       btn.addEventListener("click", () => { bar.classList.add("hidden"); this.sendActionToEngine("CLAIM_CHI", { chiCombo: combo }); });
       bar.appendChild(btn);
     });
   }
 }
 onClickKong() {
   if (this.viewState?.myClaim?.canKong) this.sendActionToEngine("CLAIM_KONG");
   else if (this.viewState?.mySelfKong?.length > 0) this.sendActionToEngine("SELF_KONG");
 }
 onClickHu() {
   if (this.viewState?.myClaim?.canHu) this.sendActionToEngine("CLAIM_HU");
   else if (this.viewState?.myCanSelfHu) this.sendActionToEngine("SELF_HU");
 }
 formatTileText(tile) {
   if (tile.suit === "wan") return `${NUM_CN[tile.val]}萬`;
   if (tile.suit === "tong") return `${NUM_CN[tile.val]}筒`;
   if (tile.suit === "tiao") return `${NUM_CN[tile.val]}條`;
   if (tile.suit === "honor") return HONOR_NAMES[tile.val - 1];
   return FLOWER_NAMES[tile.val - 1];
 }
 buildTongSVG(val) {
   const B = "#1d4ed8", R = "#dc2626", G = "#15803d";
   const dot = (cx, cy, r, c) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c}"/><circle cx="${cx}" cy="${cy}" r="${r * 0.65}" fill="none" stroke="#fff" stroke-width="1.3"/><circle cx="${cx}" cy="${cy}" r="${r * 0.25}" fill="#fff"/>`;
   const layouts = {
     1: `<circle cx="30" cy="40" r="24" fill="${G}"/><circle cx="30" cy="40" r="18" fill="none" stroke="#fde047" stroke-width="2" stroke-dasharray="4 3"/><circle cx="30" cy="40" r="12" fill="${R}"/><circle cx="30" cy="40" r="4" fill="#fff"/>`,
     2: dot(30, 23, 12, G) + dot(30, 57, 12, B),
     3: dot(16, 17, 9.5, B) + dot(30, 40, 9.5, R) + dot(44, 63, 9.5, G),
     4: dot(18, 22, 10.5, B) + dot(42, 22, 10.5, G) + dot(18, 58, 10.5, G) + dot(42, 58, 10.5, B),
     5: dot(16, 18, 9, B) + dot(44, 18, 9, G) + dot(30, 40, 9, R) + dot(16, 62, 9, G) + dot(44, 62, 9, B),
     6: dot(18, 16, 8.8, G) + dot(42, 16, 8.8, G) + dot(18, 41, 8.8, R) + dot(42, 41, 8.8, R) + dot(18, 63, 8.8, R) + dot(42, 63, 8.8, R),
     7: dot(14, 14, 7.2, G) + dot(30, 19, 7.2, G) + dot(46, 24, 7.2, G) + dot(19, 43, 8, R) + dot(41, 43, 8, R) + dot(19, 63, 8, R) + dot(41, 63, 8, R),
     8: [13, 31, 49, 67].map(y => dot(19, y, 7.6, B) + dot(41, y, 7.6, B)).join(""),
     9: [B, R, G].map((c, r) => [14, 30, 46].map(x => dot(x, 16 + r * 24, 7.6, c)).join("")).join("")
   };
   return `<svg class="tile-svg" viewBox="0 0 60 80">${layouts[val]}</svg>`;
 }
 buildTiaoSVG(val) {
   const G = "#15803d", R = "#dc2626", B = "#1d4ed8";
   const st = (x, y, w, h, c) => `<rect x="${x - w / 2}" y="${y}" width="${w}" height="${h}" rx="${w / 2}" fill="${c}"/><circle cx="${x}" cy="${y + h / 2}" r="${w * 0.24}" fill="#fff"/>`;
   const layouts = {
     1: `<circle cx="30" cy="44" r="19" fill="#dcfce7" stroke="${G}" stroke-width="2"/><path d="M30 16 C35 16,38 22,34 27 C42 30,46 42,38 54 C33 60,27 60,22 54 C14 42,18 30,26 27 C22 22,25 16,30 16 Z" fill="${G}"/><circle cx="30" cy="43" r="8" fill="${R}"/><circle cx="30" cy="43" r="4" fill="#fde047"/><polygon points="34,20 40,22 34,24" fill="${R}"/>`,
     2: st(30, 10, 9, 27, B) + st(30, 43, 9, 27, G),
     3: st(30, 10, 8.5, 27, B) + st(18, 43, 8.5, 27, G) + st(42, 43, 8.5, 27, G),
     4: st(19, 10, 8.5, 27, B) + st(41, 10, 8.5, 27, G) + st(19, 43, 8.5, 27, G) + st(41, 43, 8.5, 27, B),
     5: st(15, 10, 8, 27, G) + st(45, 10, 8, 27, B) + st(30, 26.5, 8, 27, R) + st(15, 43, 8, 27, B) + st(45, 43, 8, 27, G),
     6: [16, 30, 44].map(x => st(x, 10, 7.5, 27, G) + st(x, 43, 7.5, 27, B)).join(""),
     7: st(30, 6, 7.2, 20, R) + [16, 30, 44].map(x => st(x, 29, 7.2, 21, G) + st(x, 53, 7.2, 21, B)).join(""),
     8: [16, 30, 44].map(x => st(x, 6, 7.2, 20, G) + st(x, 53, 7.2, 20, B)).join("") + st(22, 29.5, 7.2, 21, R) + st(38, 29.5, 7.2, 21, R),
     9: [B, R, G].map((c, idx) => [6, 30, 54].map(y => st(16 + idx * 14, y, 7, 20, c)).join("")).join("")
   };
   return `<svg class="tile-svg" viewBox="0 0 60 80">${layouts[val]}</svg>`;
 }
 buildBaiSVG() {
   return `<svg class="tile-svg" viewBox="0 0 60 80"><rect x="8" y="8" width="44" height="64" rx="5" fill="none" stroke="#1d4ed8" stroke-width="3"/><rect x="13" y="13" width="34" height="54" rx="2.5" fill="none" stroke="#1d4ed8" stroke-width="1.3" stroke-dasharray="4 2.5"/><path d="M8 17 H17 V8 M43 8 V17 H52 M8 63 H17 V72 M43 72 V63 H52" fill="none" stroke="#1d4ed8" stroke-width="2"/></svg>`;
 }
 createTileElement(tile, isSmall = false) {
   const el = document.createElement("div");
   el.className = `tile ${isSmall ? "small" : ""}`;
   if (tile.suit === "tong") { el.innerHTML = this.buildTongSVG(tile.val); return el; }
   if (tile.suit === "tiao") { el.innerHTML = this.buildTiaoSVG(tile.val); return el; }
   if (tile.suit === "honor" && tile.val === 7) { el.innerHTML = this.buildBaiSVG(); return el; }
   let topText = "", subText = "", colorClass = `suit-${tile.suit}`;
   if (tile.suit === "wan") { topText = NUM_CN[tile.val]; subText = "萬"; }
   else if (tile.suit === "honor") {
     topText = HONOR_NAMES[tile.val - 1];
     if (tile.val === 5) colorClass = "suit-zhong";
     if (tile.val === 6) colorClass = "suit-fa";
   } else { topText = FLOWER_NAMES[tile.val - 1]; }
   el.classList.add(colorClass);
   el.innerHTML = `<span class="tile-top">${topText}</span>${subText ? `<span class="tile-sub">${subText}</span>` : ""}`;
   return el;
 }
 initEvents() {
   document.getElementById("btn-create-room").addEventListener("click", () => this.createMultiRoom());
   document.getElementById("btn-join-room").addEventListener("click", () => this.joinMultiRoom());
   document.getElementById("btn-copy-invite").addEventListener("click", () => this.copyInviteText());
   document.getElementById("btn-start-multi").addEventListener("click", () => this.startNewGame());
   document.getElementById("btn-leave-room").addEventListener("click", () => this.backToLobby());
   document.getElementById("btn-solo-mode").addEventListener("click", () => this.startSoloMode());
   document.getElementById("btn-back-lobby").addEventListener("click", () => this.backToLobby());
   document.getElementById("btn-new-game").addEventListener("click", () => this.startNewGame());
   document.getElementById("btn-discard").addEventListener("click", () => {
     if (this.selectedIndex !== null) {
       const idx = this.selectedIndex;
       this.selectedIndex = null;
       this.sendActionToEngine("DISCARD", { index: idx });
     }
   });
   document.getElementById("btn-chi").addEventListener("click", () => this.onClickChi());
   document.getElementById("btn-pong").addEventListener("click", () => this.sendActionToEngine("CLAIM_PONG"));
   document.getElementById("btn-kong").addEventListener("click", () => this.onClickKong());
   document.getElementById("btn-hu").addEventListener("click", () => this.onClickHu());
   document.getElementById("btn-pass").addEventListener("click", () => this.sendActionToEngine("PASS"));
   document.getElementById("dismiss-rotate").addEventListener("click", () => {
     document.getElementById("rotate-notice").classList.remove("active");
   });
 }
 checkOrientation() {
   document.getElementById("rotate-notice").classList.remove("active");
 }
}
window.addEventListener("DOMContentLoaded", () => {
 window.mahjongApp = new TaiwanMahjong16App();
});
