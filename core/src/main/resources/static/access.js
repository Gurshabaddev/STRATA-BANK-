"use strict";
const el = id => document.getElementById(id);
const message = text => { el("message").textContent = text; };
let csrf, reference, timer;

function show(view) {
  for (const name of ["signIn", "step", "profile"]) el(name).hidden = name !== view;
  for (const form of document.forms) form.reset();
  el("password").type = "password";
  el("reveal").setAttribute("aria-pressed","false");
  el("reveal").setAttribute("aria-label","Show password");
  for (const panel of document.querySelectorAll("details")) panel.open = false;
  el("eventList").replaceChildren();
  el("deviceList").replaceChildren();
  if (view !== "step") {
    el("reference").textContent = "";
    reference = null;
  }
  if (view !== "profile") {
    clearTimeout(timer);
    el("identity").textContent = "";
    el("username").value = "";
  }
  message("");
}

const errors = {
  INVALID_LOGIN: "Check your login details or wait before requesting another code.",
  INVALID_CODE: "Invalid or expired code. Return to sign-in if you need a new one.",
  INVALID_PASSWORD: "Choose a different password with at least 12 characters and at most 72 UTF-8 bytes.",
  CSRF: "Reload this page to refresh the security check.",
  UNAUTHENTICATED: "Your session has ended. Please sign in again.",
  DENIED: "Access denied. Check your credentials and role.",
  THROTTLED: "Please wait a minute before trying again."
};

async function request(path, payload) {
  const options = {cache:"no-store", credentials:"same-origin"};
  if (payload !== undefined) {
    csrf = (await request("csrf")).token;
    options.method = "POST";
    options.headers = {"Content-Type":"application/json", "X-XSRF-TOKEN":csrf};
    options.body = JSON.stringify(payload);
  }
  const result = await fetch("/api/" + path, options);
  const body = await result.text();
  const data = body ? JSON.parse(body) : {};
  if (!result.ok) {
    if (data.error === "UNAUTHENTICATED") show("signIn");
    throw new Error(errors[data.error] || "We couldn't complete that request. Please try again.");
  }
  if (path === "me" || !el("profile").hidden) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      show("signIn");
      message(errors.UNAUTHENTICATED);
    }, 15 * 60 * 1000);
  }
  return data;
}

async function profile() {
  const user = await request("me");
  show("profile");
  el("username").value = user.username;
  el("identity").textContent = user.username + " · " + user.role.replaceAll("_"," ");
  el("events").hidden = !["ADMIN","AUDITOR"].includes(user.role);
}

function bind(id, action) {
  const form = el(id);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector(".primary");
    if (button.disabled) return;
    button.disabled = true;
    message("");
    const values = Object.fromEntries(new FormData(form));
    form.reset();
    try { await action(values); }
    catch (error) { message(error.message); }
    finally { button.disabled = false; }
  });
}
el("reveal").onclick = () => {
  const reveal = el("password").type === "password";
  el("password").type = reveal ? "text" : "password";
  el("reveal").setAttribute("aria-pressed", String(reveal));
  el("reveal").setAttribute("aria-label", reveal ? "Hide password" : "Show password");
};
bind("login", async values => {
  const challenge = await request("login", values);
  show("step");
  reference = challenge.reference;
  const authenticator = reference.length === 45 && reference.startsWith("T-");
  el("reference").textContent = authenticator ? "admin.totp" : reference + ".msg";
  el("step").querySelector("p").textContent = authenticator
    ? "Read the current code from the simulated authenticator using the local inbox command."
    : "Read this message with the local inbox command on the host computer.";
  el("verify").querySelector("small").textContent = authenticator
    ? "Codes change every 30 seconds. A code can only be used once."
    : "Expires in 3 minutes. You have 3 attempts.";
  el("verify").elements.code.focus();
});
bind("verify", async ({code}) => {
  await request("mfa", {reference,code});
  await profile();
});
el("back").onclick = () => show("signIn");
bind("change", async values => {
  await request("password", values);
  show("signIn");
  message("Password changed. Sign in with your new password.");
});
el("logout").onclick = async () => {
  try { await request("logout", {}); show("signIn"); }
  catch (error) { message(error.message); }
};
el("renew").onclick = async () => {
  try {
    await request("refresh", {});
    message("Session renewed.");
  } catch (error) { message(error.message); }
};
el("devices").ontoggle = async () => {
  if (!el("devices").open) return;
  try {
    const devices = await request("devices");
    if (el("profile").hidden || !el("devices").open) return;
    el("deviceList").replaceChildren(...devices.map(device => {
      const row = document.createElement("div");
      row.textContent = device.browser + " · " + new Date(device.signedAt).toLocaleString();
      return row;
    }));
  } catch (error) { message(error.message); }
};
el("events").ontoggle = async () => {
  if (!el("events").open) return;
  try {
    const events = await request("audit");
    if (el("profile").hidden || !el("events").open) return;
    const items = events.slice(-100).reverse().map(event => {
      const row = document.createElement("div");
      row.textContent = new Date(event.occurredAt).toLocaleString() + " · Actor " + event.actor +
          " · " + event.operation + " · " + event.outcome;
      return row;
    });
    el("eventList").replaceChildren(...items);
  } catch (error) { message(error.message); }
};
(async () => {
  try {
    csrf = (await request("csrf")).token;
    try { await profile(); } catch (error) {
      if (error.message !== errors.UNAUTHENTICATED) throw error;
    }
    el("login").querySelector(".primary").disabled = false;
    for (const input of el("login").querySelectorAll("input")) input.disabled = false;
  } catch (error) {
    message(error.message);
  }
})();
