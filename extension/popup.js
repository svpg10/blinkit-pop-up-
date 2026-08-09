/**
 * popup.js — Pincode management for Price Compare extension.
 * Reads/writes pincode from chrome.storage.sync.
 * Validates 6-digit Indian pincode format.
 */

document.addEventListener('DOMContentLoaded', () => {
  const input = document.getElementById('pincode-input');
  const saveBtn = document.getElementById('save-btn');
  const errorMsg = document.getElementById('error-msg');
  const savedMsg = document.getElementById('saved-msg');
  const btnText = saveBtn.querySelector('.btn-text');
  const btnCheck = saveBtn.querySelector('.btn-check');

  // Load saved pincode on popup open
  chrome.storage.sync.get(['pincode'], (result) => {
    if (result.pincode) {
      input.value = result.pincode;
      input.classList.add('has-value');
    }
  });

  // Only allow numeric input
  input.addEventListener('input', () => {
    input.value = input.value.replace(/\D/g, '').slice(0, 6);
    hideMessages();

    if (input.value.length > 0) {
      input.classList.add('has-value');
    } else {
      input.classList.remove('has-value');
    }
  });

  // Save on Enter key
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      savePincode();
    }
  });

  // Save on button click
  saveBtn.addEventListener('click', savePincode);

  function savePincode() {
    const pincode = input.value.trim();

    if (!isValidPincode(pincode)) {
      showError();
      return;
    }

    chrome.storage.sync.set({ pincode }, () => {
      showSuccess();
    });
  }

  function isValidPincode(pincode) {
    // Indian pincodes: 6 digits, first digit is 1-9
    return /^[1-9][0-9]{5}$/.test(pincode);
  }

  function showError() {
    errorMsg.classList.remove('hidden');
    savedMsg.classList.add('hidden');
    input.classList.add('input-error');
    input.focus();

    setTimeout(() => {
      input.classList.remove('input-error');
    }, 600);
  }

  function showSuccess() {
    savedMsg.classList.remove('hidden');
    errorMsg.classList.add('hidden');
    input.classList.remove('input-error');

    // Animate button to checkmark
    btnText.classList.add('hidden');
    btnCheck.classList.remove('hidden');
    saveBtn.classList.add('success');

    setTimeout(() => {
      btnText.classList.remove('hidden');
      btnCheck.classList.add('hidden');
      saveBtn.classList.remove('success');
    }, 2000);

    setTimeout(() => {
      savedMsg.classList.add('hidden');
    }, 3000);
  }

  function hideMessages() {
    errorMsg.classList.add('hidden');
    savedMsg.classList.add('hidden');
    input.classList.remove('input-error');
  }
});
