import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  orderBy,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  arrayUnion
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';

// =========================================================================
// 1. ตั้งค่าการเชื่อมต่อ FIREBASE
// =========================================================================
const firebaseConfig = {
  apiKey: "AIzaSyD7hJi0HwoPike8gHGZVoP2AJz4KC9w6-0",
  authDomain: "expense-ec1d3.firebaseapp.com",
  projectId: "expense-ec1d3",
  storageBucket: "expense-ec1d3.firebasestorage.app",
  messagingSenderId: "125204502622",
  appId: "1:125204502622:web:487f064c5c29c4b69a3ccf"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// สถานะแอปพลิเคชันและตัวจัดการ Real-time Listeners
let authMode = 'login';
let currentUser = null;
let currentProfile = null;
let activeTripId = null;
let activeTripData = null;
let tripExpenses = [];
let tripSettlements = [];
let myTransferQueue = [];

let unsubTripsList = null;
let unsubTripDoc = null;
let unsubExpenses = null;
let unsubSettlements = null;

function showToast(message, isError = false) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.className = isError ? 'toast-box toast-error' : 'toast-box';
  setTimeout(() => {
    toast.classList.add('hidden');
  }, 4000);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatSatang(satang) {
  return (Number(satang || 0) / 100).toFixed(2);
}

// =========================================================================
// 2. ระบบยืนยันตัวตน (FIREBASE AUTHENTICATION & USER PROFILE)
// =========================================================================
function switchAuthMode(mode) {
  authMode = mode;
  const regFields = document.getElementById('register-fields');
  const tabLogin = document.getElementById('tab-login');
  const tabReg = document.getElementById('tab-register');
  const btn = document.getElementById('auth-submit-btn');
  const pwInput = document.getElementById('auth-password');

  if (mode === 'register') {
    regFields.classList.remove('hidden');
    document.getElementById('auth-name').required = true;
    document.getElementById('auth-promptpay').required = true;
    pwInput.setAttribute('autocomplete', 'new-password');
    tabReg.classList.add('active');
    tabLogin.classList.remove('active');
    btn.textContent = 'สร้างบัญชีและเข้าใช้งาน';
  } else {
    regFields.classList.add('hidden');
    document.getElementById('auth-name').required = false;
    document.getElementById('auth-promptpay').required = false;
    pwInput.setAttribute('autocomplete', 'current-password');
    tabLogin.classList.add('active');
    tabReg.classList.remove('active');
    btn.textContent = 'เข้าสู่ระบบ';
  }
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  const btn = document.getElementById('auth-submit-btn');
  btn.disabled = true;

  try {
    if (authMode === 'register') {
      const fullName = document.getElementById('auth-name').value.trim();
      const promptpayId = document.getElementById('auth-promptpay').value.replace(/\D/g, '');
      if (promptpayId.length !== 10 && promptpayId.length !== 13) {
        throw new Error('กรุณากรอกเบอร์พร้อมเพย์ 10 หลัก หรือเลขบัตรประชาชน 13 หลัก');
      }
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await setDoc(doc(db, 'users', cred.user.uid), {
        fullName,
        promptpayId,
        updatedAt: serverTimestamp()
      });
      showToast('สร้างบัญชีสำเร็จ กำลังเข้าสู่ระบบ');
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
  } catch (err) {
    showToast(err.message || 'เกิดข้อผิดพลาดในการยืนยันตัวตน', true);
  } finally {
    btn.disabled = false;
  }
}

async function handleLogout() {
  cleanupTripListeners();
  if (unsubTripsList) {
    unsubTripsList();
    unsubTripsList = null;
  }
  await signOut(auth);
}

async function loadUserProfile(uid) {
  const snap = await getDoc(doc(db, 'users', uid));
  if (snap.exists()) {
    currentProfile = snap.data();
  } else {
    currentProfile = { fullName: 'ผู้ใช้งาน', promptpayId: '' };
  }
  document.getElementById('header-user-name').textContent = currentProfile.fullName;
  document.getElementById('header-user-pp').textContent = `PromptPay: ${currentProfile.promptpayId || 'ยังไม่ระบุ'}`;
}

function openProfileModal() {
  document.getElementById('profile-name-input').value = currentProfile?.fullName || '';
  document.getElementById('profile-pp-input').value = currentProfile?.promptpayId || '';
  document.getElementById('profile-modal').classList.remove('hidden');
}

function closeProfileModal() {
  document.getElementById('profile-modal').classList.add('hidden');
}

async function handleUpdateProfile(e) {
  e.preventDefault();
  const fullName = document.getElementById('profile-name-input').value.trim();
  const promptpayId = document.getElementById('profile-pp-input').value.replace(/\D/g, '');
  if (promptpayId.length !== 10 && promptpayId.length !== 13) {
    showToast('เบอร์พร้อมเพย์ต้องมี 10 หลัก หรือเลขบัตรประชาชน 13 หลัก', true);
    return;
  }
  try {
    await setDoc(doc(db, 'users', currentUser.uid), {
      fullName,
      promptpayId,
      updatedAt: serverTimestamp()
    }, { merge: true });

    await loadUserProfile(currentUser.uid);

    if (activeTripId) {
      await updateDoc(doc(db, 'trips', activeTripId), {
        [`members.${currentUser.uid}`]: { fullName, promptpayId }
      });
    }
    closeProfileModal();
    showToast('บันทึกข้อมูลพร้อมเพย์เรียบร้อยแล้ว');
  } catch (err) {
    showToast(err.message, true);
  }
}

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  if (user) {
    document.getElementById('auth-view').classList.add('hidden');
    document.getElementById('app-view').classList.remove('hidden');
    await loadUserProfile(user.uid);
    subscribeTripsList();
  } else {
    cleanupTripListeners();
    if (unsubTripsList) {
      unsubTripsList();
      unsubTripsList = null;
    }
    document.getElementById('auth-view').classList.remove('hidden');
    document.getElementById('app-view').classList.add('hidden');
  }
});

// =========================================================================
// 3. การจัดการกลุ่ม / ทริป แบบ REALTIME
// =========================================================================
function subscribeTripsList() {
  if (unsubTripsList) unsubTripsList();
  const q = query(
    collection(db, 'trips'),
    where('memberIds', 'array-contains', currentUser.uid)
  );

  unsubTripsList = onSnapshot(q, (snapshot) => {
    const trips = [];
    snapshot.forEach(d => trips.push({ id: d.id, ...d.data() }));
    trips.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

    const container = document.getElementById('trips-list');
    if (trips.length === 0) {
      container.innerHTML = `<div class="col-span-full empty-box">ยังไม่มีกลุ่มค่าใช้จ่าย สร้างกลุ่มใหม่หรือกรอกรหัสเชิญด้านบนเพื่อเริ่มต้น</div>`;
      return;
    }

    container.innerHTML = trips.map(trip => {
      const dateLabel = trip.createdAt?.toDate
        ? trip.createdAt.toDate().toLocaleDateString('th-TH')
        : 'เพิ่งสร้าง';
      const count = (trip.memberIds || []).length;
      return `
        <div data-open-trip="${escapeHtml(trip.id)}" class="trip-card">
          <div class="flex items-center justify-between">
            <span style="border-radius: 0.25rem; background-color: #f4f4f5; padding: 0.125rem 0.5rem; font-size: 0.6875rem; font-weight: 600; letter-spacing: 0.05em; color: #3f3f46;">${escapeHtml(trip.inviteCode)}</span>
            <span style="font-size: 0.75rem; color: #a1a1aa;">${dateLabel}</span>
          </div>
          <h4 class="mt-3" style="font-size: 1rem; font-weight: 700; color: #18181b;">${escapeHtml(trip.title)}</h4>
          <div class="mt-2" style="font-size: 0.75rem; font-weight: 500; color: #71717a;">สมาชิก ${count} คน • คลิกเพื่อเปิดดูบิล</div>
        </div>
      `;
    }).join('');
  }, (err) => {
    showToast(err.message, true);
  });
}

function generateInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  return Array.from(arr, b => chars[b % chars.length]).join('');
}

async function handleCreateTrip(e) {
  e.preventDefault();
  const titleInput = document.getElementById('new-trip-title');
  const title = titleInput.value.trim();
  const btn = document.getElementById('create-trip-btn');
  if (!title) return;
  btn.disabled = true;

  try {
    const tripRef = doc(collection(db, 'trips'));
    const code = generateInviteCode();
    const codeRef = doc(db, 'invite_codes', code);

    await runTransaction(db, async (tx) => {
      const codeSnap = await tx.get(codeRef);
      if (codeSnap.exists()) {
        throw new Error('รหัสเชิญซ้ำ กรุณากดสร้างกลุ่มอีกครั้ง');
      }
      tx.set(tripRef, {
        title,
        inviteCode: code,
        createdBy: currentUser.uid,
        memberIds: [currentUser.uid],
        members: {
          [currentUser.uid]: {
            fullName: currentProfile.fullName,
            promptpayId: currentProfile.promptpayId
          }
        },
        createdAt: serverTimestamp()
      });
      tx.set(codeRef, {
        tripId: tripRef.id,
        createdBy: currentUser.uid
      });
    });

    titleInput.value = '';
    showToast('สร้างกลุ่มเรียบร้อยแล้ว');
    openTrip(tripRef.id);
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
}

async function handleJoinTrip(e) {
  e.preventDefault();
  const codeInput = document.getElementById('join-trip-code');
  const code = codeInput.value.trim().toUpperCase();
  const btn = document.getElementById('join-trip-btn');
  if (code.length !== 6) {
    showToast('กรุณากรอกรหัสเชิญ 6 หลักให้ถูกต้อง', true);
    return;
  }
  btn.disabled = true;

  try {
    const codeSnap = await getDoc(doc(db, 'invite_codes', code));
    if (!codeSnap.exists()) {
      throw new Error('ไม่พบกลุ่มจากรหัสเชิญนี้');
    }
    const tripId = codeSnap.data().tripId;
    const tripRef = doc(db, 'trips', tripId);

    await updateDoc(tripRef, {
      memberIds: arrayUnion(currentUser.uid),
      [`members.${currentUser.uid}`]: {
        fullName: currentProfile.fullName,
        promptpayId: currentProfile.promptpayId
      }
    });

    codeInput.value = '';
    showToast('เข้าร่วมกลุ่มสำเร็จ');
    openTrip(tripId);
  } catch (err) {
    showToast(err.message || 'ไม่สามารถเข้าร่วมกลุ่มได้', true);
  } finally {
    btn.disabled = false;
  }
}

function cleanupTripListeners() {
  if (unsubTripDoc) { unsubTripDoc(); unsubTripDoc = null; }
  if (unsubExpenses) { unsubExpenses(); unsubExpenses = null; }
  if (unsubSettlements) { unsubSettlements(); unsubSettlements = null; }
  activeTripId = null;
  activeTripData = null;
  tripExpenses = [];
  tripSettlements = [];
}

function openTrip(tripId) {
  cleanupTripListeners();
  activeTripId = tripId;

  document.getElementById('lobby-section').classList.add('hidden');
  document.getElementById('trip-section').classList.remove('hidden');
  document.getElementById('back-to-trips-btn').classList.remove('hidden');

  unsubTripDoc = onSnapshot(doc(db, 'trips', tripId), async (snap) => {
    if (!snap.exists()) {
      showToast('ไม่พบข้อมูลกลุ่มนี้', true);
      closeTrip();
      return;
    }
    activeTripData = snap.data();
    document.getElementById('trip-title').textContent = activeTripData.title;
    document.getElementById('trip-invite-badge').textContent = `CODE: ${activeTripData.inviteCode}`;

    const membersMap = activeTripData.members || {};
    const names = (activeTripData.memberIds || []).map(uid => membersMap[uid]?.fullName || 'สมาชิก');
    document.getElementById('trip-members-text').textContent = `สมาชิก (${names.length} คน): ${names.join(', ')}`;

    const myInTrip = membersMap[currentUser.uid];
    if (currentProfile && (!myInTrip || myInTrip.promptpayId !== currentProfile.promptpayId || myInTrip.fullName !== currentProfile.fullName)) {
      updateDoc(doc(db, 'trips', tripId), {
        [`members.${currentUser.uid}`]: {
          fullName: currentProfile.fullName,
          promptpayId: currentProfile.promptpayId
        }
      }).catch(() => {});
    }

    recomputeAllViews();
  }, (err) => {
    showToast('ไม่มีสิทธิ์เข้าถึงกลุ่มนี้: ' + err.message, true);
    closeTrip();
  });

  const expQuery = query(collection(db, 'trips', tripId, 'expenses'), orderBy('createdAt', 'desc'));
  unsubExpenses = onSnapshot(expQuery, (snap) => {
    tripExpenses = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    recomputeAllViews();
  });

  const setQuery = query(collection(db, 'trips', tripId, 'settlements'), orderBy('createdAt', 'desc'));
  unsubSettlements = onSnapshot(setQuery, (snap) => {
    tripSettlements = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    recomputeAllViews();
  });
}

function closeTrip() {
  cleanupTripListeners();
  document.getElementById('trip-section').classList.add('hidden');
  document.getElementById('lobby-section').classList.remove('hidden');
  document.getElementById('back-to-trips-btn').classList.add('hidden');
}

function copyInviteCode() {
  if (!activeTripData?.inviteCode) return;
  navigator.clipboard.writeText(activeTripData.inviteCode);
  showToast(`คัดลอกรหัสเชิญ ${activeTripData.inviteCode} แล้ว`);
}

// =========================================================================
// 4. คำนวณตัดยอดสุทธิในหน่วยสตางค์ (INTEGER-SATANG DEBT SIMPLIFICATION)
// =========================================================================
function getMemberInfo(uid) {
  return activeTripData?.members?.[uid] || { fullName: 'สมาชิก', promptpayId: '' };
}

function recomputeAllViews() {
  if (!activeTripData) return;
  renderExpensesList();
  renderSettledHistory();
  calculateAndRenderNetSettlements();
}

function calculateAndRenderNetSettlements() {
  const memberIds = activeTripData.memberIds || [];
  const balancesSatang = {};
  memberIds.forEach(uid => { balancesSatang[uid] = 0; });

  tripExpenses.forEach(exp => {
    if (balancesSatang[exp.paidBy] !== undefined) {
      balancesSatang[exp.paidBy] += Number(exp.amountSatang || 0);
    }
    (exp.splits || []).forEach(sp => {
      if (balancesSatang[sp.userId] !== undefined) {
        balancesSatang[sp.userId] -= Number(sp.amountSatang || 0);
      }
    });
  });

  tripSettlements.forEach(st => {
    if (balancesSatang[st.fromUser] !== undefined) balancesSatang[st.fromUser] += Number(st.amountSatang || 0);
    if (balancesSatang[st.toUser] !== undefined) balancesSatang[st.toUser] -= Number(st.amountSatang || 0);
  });

  const debtors = [];
  const creditors = [];

  Object.entries(balancesSatang).forEach(([uid, netSatang]) => {
    if (netSatang < 0) debtors.push({ uid, info: getMemberInfo(uid), amountSatang: Math.abs(netSatang) });
    if (netSatang > 0) creditors.push({ uid, info: getMemberInfo(uid), amountSatang: netSatang });
  });

  debtors.sort((a, b) => b.amountSatang - a.amountSatang);
  creditors.sort((a, b) => b.amountSatang - a.amountSatang);

  const transfers = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const paySatang = Math.min(debtors[i].amountSatang, creditors[j].amountSatang);
    transfers.push({
      fromUid: debtors[i].uid,
      fromInfo: debtors[i].info,
      toUid: creditors[j].uid,
      toInfo: creditors[j].info,
      amountSatang: paySatang
    });
    debtors[i].amountSatang -= paySatang;
    creditors[j].amountSatang -= paySatang;
    if (debtors[i].amountSatang === 0) i++;
    if (creditors[j].amountSatang === 0) j++;
  }

  myTransferQueue = transfers.filter(t => t.fromUid === currentUser.uid);
  const queueBtn = document.getElementById('open-queue-btn');
  if (myTransferQueue.length > 0) {
    queueBtn.classList.remove('hidden');
    document.getElementById('queue-count-badge').textContent = myTransferQueue.length;
  } else {
    queueBtn.classList.add('hidden');
  }

  const container = document.getElementById('settlement-summary-list');
  if (transfers.length === 0) {
    container.innerHTML = `<div class="py-6" style="text-align: center; font-size: 0.875rem; font-weight: 500; color: #047857;">เคลียร์ยอดครบถ้วนทั้งหมดแล้ว ไม่มียอดค้างโอนในกลุ่ม</div>`;
    return;
  }

  container.innerHTML = transfers.map(t => {
    const isMePayer = t.fromUid === currentUser.uid;
    return `
      <div class="flex flex-col justify-between gap-2 py-3-5 sm-row">
        <div style="font-size: 0.875rem;">
          <span style="font-weight: 600; color: #18181b;">${escapeHtml(t.fromInfo.fullName)}</span>
          <span style="margin: 0 0.5rem; color: #a1a1aa;">ต้องโอนให้</span>
          <span style="font-weight: 600; color: #18181b;">${escapeHtml(t.toInfo.fullName)}</span>
        </div>
        <div class="flex items-center gap-3">
          <span class="tabular-nums" style="font-size: 1rem; font-weight: 700; color: #18181b;">${formatSatang(t.amountSatang)} บาท</span>
          ${isMePayer
            ? `<button type="button" data-open-queue="true" class="btn-sm-dark">สแกน QR โอนเงิน</button>`
            : `<span class="badge-pending">รอการโอน</span>`
          }
        </div>
      </div>
    `;
  }).join('');
}

function renderExpensesList() {
  const container = document.getElementById('expenses-list');
  if (tripExpenses.length === 0) {
    container.innerHTML = `<div class="py-6" style="text-align: center; font-size: 0.75rem; color: #a1a1aa;">ยังไม่มีรายการค่าใช้จ่าย</div>`;
    return;
  }
  container.innerHTML = tripExpenses.map(exp => {
    const splitNames = (exp.splits || []).map(s => getMemberInfo(s.userId).fullName).join(', ');
    return `
      <div class="py-3">
        <div class="flex items-center justify-between">
          <span style="font-size: 0.875rem; font-weight: 600; color: #18181b;">${escapeHtml(exp.title)}</span>
          <span class="tabular-nums" style="font-size: 0.875rem; font-weight: 700; color: #18181b;">${formatSatang(exp.amountSatang)} บาท</span>
        </div>
        <div class="mt-1" style="font-size: 0.75rem; color: #71717a;">
          สำรองจ่ายโดย <span style="font-weight: 500; color: #3f3f46;">${escapeHtml(getMemberInfo(exp.paidBy).fullName)}</span> • หาร ${(exp.splits || []).length} คน (${escapeHtml(splitNames)})
        </div>
      </div>
    `;
  }).join('');
}

function renderSettledHistory() {
  const container = document.getElementById('settled-history-list');
  if (tripSettlements.length === 0) {
    container.innerHTML = `<div class="py-6" style="text-align: center; font-size: 0.75rem; color: #a1a1aa;">ยังไม่มีประวัติการโอนคืนในกลุ่มนี้</div>`;
    return;
  }
  container.innerHTML = tripSettlements.map(st => {
    const timeText = st.createdAt?.toDate
      ? st.createdAt.toDate().toLocaleString('th-TH')
      : 'กำลังบันทึกเวลา';
    return `
      <div class="flex items-center justify-between py-3">
        <div>
          <div style="font-size: 0.875rem; color: #18181b;">
            <span style="font-weight: 600;">${escapeHtml(getMemberInfo(st.fromUser).fullName)}</span>
            <span style="color: #a1a1aa;"> โอนให้ </span>
            <span style="font-weight: 600;">${escapeHtml(getMemberInfo(st.toUser).fullName)}</span>
          </div>
          <div class="tabular-nums" style="margin-top: 0.125rem; font-size: 0.75rem; font-weight: 500; color: #047857;">
            ชำระแล้ว ${formatSatang(st.amountSatang)} บาท • ${timeText}
          </div>
        </div>
        <button type="button" data-view-slip="${escapeHtml(st.id)}" class="btn-subtle">
          ดูสลิป
        </button>
      </div>
    `;
  }).join('');
}

// =========================================================================
// 5. บันทึกรายจ่ายใหม่ (EXPENSE CREATION)
// =========================================================================
function openExpenseModal() {
  if (!activeTripData) return;
  const memberIds = activeTripData.memberIds || [];

  const paidBySelect = document.getElementById('exp-paid-by');
  paidBySelect.innerHTML = memberIds.map(uid =>
    `<option value="${escapeHtml(uid)}" ${uid === currentUser.uid ? 'selected' : ''}>${escapeHtml(getMemberInfo(uid).fullName)}</option>`
  ).join('');

  const splitContainer = document.getElementById('exp-split-members');
  splitContainer.innerHTML = memberIds.map(uid => `
    <label class="split-item">
      <span>${escapeHtml(getMemberInfo(uid).fullName)}</span>
      <input type="checkbox" name="split-member" value="${escapeHtml(uid)}" checked style="width: 1rem; height: 1rem; accent-color: #18181b;" />
    </label>
  `).join('');

  document.getElementById('expense-modal').classList.remove('hidden');
}

function closeExpenseModal() {
  document.getElementById('expense-modal').classList.add('hidden');
}

function toggleAllSplitMembers() {
  const boxes = document.querySelectorAll('input[name="split-member"]');
  const allChecked = Array.from(boxes).every(b => b.checked);
  boxes.forEach(b => { b.checked = !allChecked; });
}

async function handleCreateExpense(e) {
  e.preventDefault();
  const title = document.getElementById('exp-title').value.trim();
  const amountFloat = parseFloat(document.getElementById('exp-amount').value);
  const totalSatang = Math.round(amountFloat * 100);
  const paidBy = document.getElementById('exp-paid-by').value;
  const selectedUsers = Array.from(document.querySelectorAll('input[name="split-member"]:checked')).map(b => b.value);

  if (!title || totalSatang <= 0) {
    showToast('กรุณาระบุชื่อรายการและจำนวนเงินที่ถูกต้อง', true);
    return;
  }
  if (selectedUsers.length === 0) {
    showToast('กรุณาเลือกผู้ร่วมหารอย่างน้อย 1 คน', true);
    return;
  }

  const btn = document.getElementById('exp-submit-btn');
  btn.disabled = true;

  try {
    const count = selectedUsers.length;
    const baseSatang = Math.floor(totalSatang / count);
    const remainderSatang = totalSatang - (baseSatang * count);

    const splits = selectedUsers.map((uid, index) => ({
      userId: uid,
      amountSatang: index === 0 ? baseSatang + remainderSatang : baseSatang
    }));

    const expRef = doc(collection(db, 'trips', activeTripId, 'expenses'));
    await setDoc(expRef, {
      title,
      amountSatang: totalSatang,
      paidBy,
      splits,
      createdBy: currentUser.uid,
      createdAt: serverTimestamp()
    });

    document.getElementById('exp-title').value = '';
    document.getElementById('exp-amount').value = '';
    closeExpenseModal();
    showToast('บันทึกรายจ่ายเรียบร้อยแล้ว');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
}

// =========================================================================
// 6. สร้าง PROMPTPAY QR (EMVCo + CRC16) และระบบคิวสแกนต่อเนื่อง
// =========================================================================
function crc16CCITT(data) {
  let crc = 0xFFFF;
  for (let i = 0; i < data.length; i++) {
    crc ^= data.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
      } else {
        crc = (crc << 1) & 0xFFFF;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(tag, value) {
  const len = value.length.toString().padStart(2, '0');
  return `${tag}${len}${value}`;
}

function generatePromptPayPayload(rawId, amountSatang) {
  const cleanId = (rawId || '').replace(/\D/g, '');
  let targetTag = '';
  if (cleanId.length === 10 && cleanId.startsWith('0')) {
    targetTag = tlv('01', '0066' + cleanId.slice(1));
  } else if (cleanId.length === 13) {
    targetTag = tlv('02', cleanId);
  } else {
    throw new Error('ผู้รับเงินยังไม่ได้ตั้งค่าเบอร์พร้อมเพย์หรือเลขบัตรประชาชนที่ถูกต้อง');
  }

  const merchantAccountInfo = tlv('00', 'A000000677010111') + targetTag;
  const amountStr = (amountSatang / 100).toFixed(2);

  const payloadWithoutCrc =
    tlv('00', '01') +
    tlv('01', '12') +
    tlv('29', merchantAccountInfo) +
    tlv('53', '764') +
    tlv('54', amountStr) +
    tlv('58', 'TH') +
    '6304';

  return payloadWithoutCrc + crc16CCITT(payloadWithoutCrc);
}

function openQueueModal() {
  if (myTransferQueue.length === 0) {
    showToast('ไม่มียอดค้างโอนในคิวของคุณแล้ว');
    return;
  }
  renderCurrentQueueStep();
  document.getElementById('queue-modal').classList.remove('hidden');
}

function closeQueueModal() {
  document.getElementById('queue-modal').classList.add('hidden');
}

function renderCurrentQueueStep() {
  const item = myTransferQueue[0];
  if (!item) {
    closeQueueModal();
    showToast('โอนเคลียร์ยอดครบทุกคนในคิวเรียบร้อยแล้ว');
    return;
  }

  document.getElementById('queue-step-label').textContent =
    `คิวโอนเงินคงเหลือ ${myTransferQueue.length} รายการ (กำลังดำเนินการรายการที่ 1)`;
  document.getElementById('queue-recipient-name').textContent = item.toInfo.fullName;
  document.getElementById('queue-recipient-pp').textContent = `พร้อมเพย์: ${item.toInfo.promptpayId || 'ยังไม่ระบุ'}`;
  document.getElementById('queue-amount').textContent = `${formatSatang(item.amountSatang)} บาท`;
  document.getElementById('slip-file-input').value = '';

  const qrContainer = document.getElementById('promptpay-qr-container');
  qrContainer.innerHTML = '';

  try {
    const payload = generatePromptPayPayload(item.toInfo.promptpayId, item.amountSatang);
    new window.QRCode(qrContainer, {
      text: payload,
      width: 210,
      height: 210,
      colorDark: '#09090b',
      colorLight: '#ffffff',
      correctLevel: window.QRCode.CorrectLevel.M
    });
  } catch (err) {
    qrContainer.innerHTML = `<div style="padding: 1rem; font-size: 0.75rem; color: #dc2626;">${escapeHtml(err.message)}</div>`;
  }
}

function downloadCurrentQR() {
  const item = myTransferQueue[0];
  const canvas = document.querySelector('#promptpay-qr-container canvas');
  if (!canvas || !item) return;
  const link = document.createElement('a');
  link.download = `PromptPay_${item.toInfo.fullName}_${formatSatang(item.amountSatang)}THB.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

// =========================================================================
// 7. ตรวจสอบไฟล์ภาพ (MAGIC BYTES) + QR บนสลิป + ATOMIC TRANSACTION กันสลิปซ้ำ
// =========================================================================
async function verifyImageMagicBytes(file) {
  const allowedMimes = ['image/png', 'image/jpeg', 'image/webp'];
  if (!allowedMimes.includes(file.type)) {
    throw new Error('อนุญาตเฉพาะไฟล์รูปภาพ PNG, JPG หรือ WEBP เท่านั้น');
  }
  if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
    throw new Error('ขนาดไฟล์สลิปต้องไม่เกิน 10 MB');
  }

  const headerBuffer = await file.slice(0, 12).arrayBuffer();
  const bytes = new Uint8Array(headerBuffer);

  const isPng =
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47 &&
    bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A;

  const isJpeg = bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF;

  const isWebp =
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;

  if (!isPng && !isJpeg && !isWebp) {
    throw new Error('โครงสร้างไฟล์ไม่ถูกต้อง กรุณาอัปโหลดไฟล์รูปภาพสลิปจริงเท่านั้น');
  }
}

async function processSlipImage(file) {
  await verifyImageMagicBytes(file);

  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scanMax = 1400;
      let sw = img.width, sh = img.height;
      if (sw > scanMax || sh > scanMax) {
        const r = Math.min(scanMax / sw, scanMax / sh);
        sw = Math.round(sw * r);
        sh = Math.round(sh * r);
      }
      const scanCanvas = document.createElement('canvas');
      scanCanvas.width = sw;
      scanCanvas.height = sh;
      const sCtx = scanCanvas.getContext('2d');
      sCtx.drawImage(img, 0, 0, sw, sh);

      const imageData = sCtx.getImageData(0, 0, sw, sh);
      const code = window.jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'dontInvert'
      });

      if (!code || !code.data) {
        URL.revokeObjectURL(url);
        reject(new Error('ไม่พบ QR Code บนสลิป กรุณาอัปโหลดรูปสลิปต้นฉบับที่เห็น QR Code ชัดเจน'));
        return;
      }
      if (!code.data.startsWith('00') || code.data.length < 30) {
        URL.revokeObjectURL(url);
        reject(new Error('QR Code บนรูปภาพไม่ตรงกับรูปแบบสลิปธนาคาร'));
        return;
      }

      // แปลงเป็น JPEG ใหม่ทั้งหมดเพื่อตัดสคริปต์แฝงหรือ Metadata ที่ไม่จำเป็นออก
      const proofMax = 560;
      let pw = img.width, ph = img.height;
      if (pw > proofMax || ph > proofMax) {
        const r = Math.min(proofMax / pw, proofMax / ph);
        pw = Math.round(pw * r);
        ph = Math.round(ph * r);
      }
      const proofCanvas = document.createElement('canvas');
      proofCanvas.width = pw;
      proofCanvas.height = ph;
      proofCanvas.getContext('2d').drawImage(img, 0, 0, pw, ph);
      const compressedBase64 = proofCanvas.toDataURL('image/jpeg', 0.65);

      URL.revokeObjectURL(url);
      resolve({ qrRawData: code.data, compressedBase64 });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
    };
    img.src = url;
  });
}

async function sha256Hex(text) {
  const msgBuffer = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
  return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function handleVerifyAndSubmitSlip(e) {
  e.preventDefault();
  const currentItem = myTransferQueue[0];
  const file = document.getElementById('slip-file-input').files[0];
  if (!currentItem || !file) return;

  const btn = document.getElementById('verify-slip-btn');
  btn.disabled = true;
  btn.textContent = 'กำลังตรวจสอบสลิป...';

  try {
    const { qrRawData, compressedBase64 } = await processSlipImage(file);
    const slipHash = await sha256Hex(qrRawData);

    const usedSlipRef = doc(db, 'used_slips', slipHash);
    const settlementRef = doc(collection(db, 'trips', activeTripId, 'settlements'));
    const proofRef = doc(db, 'trips', activeTripId, 'slip_proofs', settlementRef.id);

    await runTransaction(db, async (tx) => {
      const usedSnap = await tx.get(usedSlipRef);
      if (usedSnap.exists()) {
        throw new Error('สลิปนี้ถูกใช้งานในระบบแล้ว ไม่สามารถนำสลิปเดิมมายืนยันซ้ำได้');
      }

      tx.set(usedSlipRef, {
        usedBy: currentUser.uid,
        tripId: activeTripId,
        settlementId: settlementRef.id,
        usedAt: serverTimestamp()
      });

      tx.set(settlementRef, {
        fromUser: currentUser.uid,
        toUser: currentItem.toUid,
        amountSatang: currentItem.amountSatang,
        slipHash,
        slipRawData: qrRawData,
        createdAt: serverTimestamp()
      });

      tx.set(proofRef, {
        uploadedBy: currentUser.uid,
        imageData: compressedBase64,
        createdAt: serverTimestamp()
      });
    });

    showToast(`ยืนยันการโอนให้ ${currentItem.toInfo.fullName} เรียบร้อยแล้ว`);

    setTimeout(() => {
      if (myTransferQueue.length > 0) {
        renderCurrentQueueStep();
      } else {
        closeQueueModal();
      }
    }, 350);
  } catch (err) {
    showToast(err.message || 'เกิดข้อผิดพลาดในการตรวจสอบสลิป', true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'ยืนยันสลิปและไปคิวถัดไป';
  }
}

async function viewSlipProof(settlementId) {
  try {
    const snap = await getDoc(doc(db, 'trips', activeTripId, 'slip_proofs', settlementId));
    if (!snap.exists() || !snap.data().imageData) {
      showToast('ไม่พบข้อมูลรูปภาพสลิป', true);
      return;
    }
    const imgData = snap.data().imageData;
    if (!imgData.startsWith('data:image/jpeg;base64,')) {
      showToast('รูปแบบข้อมูลรูปภาพไม่ถูกต้อง', true);
      return;
    }
    document.getElementById('slip-viewer-img').src = imgData;
    document.getElementById('slip-viewer-modal').classList.remove('hidden');
  } catch (err) {
    showToast('ไม่มีสิทธิ์เข้าถึงรูปสลิปนี้', true);
  }
}

// =========================================================================
// 8. ผูก EVENT LISTENERS ทั้งหมดแบบปลอด INLINE SCRIPT
// =========================================================================
document.getElementById('tab-login').addEventListener('click', () => switchAuthMode('login'));
document.getElementById('tab-register').addEventListener('click', () => switchAuthMode('register'));
document.getElementById('auth-form').addEventListener('submit', handleAuthSubmit);

document.getElementById('back-to-trips-btn').addEventListener('click', closeTrip);
document.getElementById('open-profile-btn').addEventListener('click', openProfileModal);
document.getElementById('logout-btn').addEventListener('click', handleLogout);

document.getElementById('create-trip-form').addEventListener('submit', handleCreateTrip);
document.getElementById('join-trip-form').addEventListener('submit', handleJoinTrip);

document.getElementById('trips-list').addEventListener('click', (e) => {
  const card = e.target.closest('[data-open-trip]');
  if (card) openTrip(card.getAttribute('data-open-trip'));
});

document.getElementById('trip-invite-badge').addEventListener('click', copyInviteCode);
document.getElementById('open-expense-btn').addEventListener('click', openExpenseModal);
document.getElementById('open-queue-btn').addEventListener('click', openQueueModal);

document.getElementById('settlement-summary-list').addEventListener('click', (e) => {
  if (e.target.closest('[data-open-queue]')) openQueueModal();
});

document.getElementById('settled-history-list').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-view-slip]');
  if (btn) viewSlipProof(btn.getAttribute('data-view-slip'));
});

document.getElementById('close-expense-btn').addEventListener('click', closeExpenseModal);
document.getElementById('create-expense-form').addEventListener('submit', handleCreateExpense);
document.getElementById('toggle-all-splits-btn').addEventListener('click', toggleAllSplitMembers);

document.getElementById('close-queue-btn').addEventListener('click', closeQueueModal);
document.getElementById('download-qr-btn').addEventListener('click', downloadCurrentQR);
document.getElementById('verify-slip-form').addEventListener('submit', handleVerifyAndSubmitSlip);

document.getElementById('close-profile-btn').addEventListener('click', closeProfileModal);
document.getElementById('update-profile-form').addEventListener('submit', handleUpdateProfile);

document.getElementById('slip-viewer-modal').addEventListener('click', () => {
  document.getElementById('slip-viewer-modal').classList.add('hidden');
});
document.getElementById('slip-viewer-card').addEventListener('click', (e) => {
  e.stopPropagation();
});
document.getElementById('close-slip-viewer-btn').addEventListener('click', () => {
  document.getElementById('slip-viewer-modal').classList.add('hidden');
});
