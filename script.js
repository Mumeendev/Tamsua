
"use strict";

const pages = document.querySelectorAll(".page");
const navLinks = document.querySelectorAll("[data-page]");
const mainNav = document.getElementById("mainNav");
const menuToggle = document.getElementById("menuToggle");

function showPage(pageId) {
  const target = document.getElementById(pageId) || document.getElementById("home");

  pages.forEach(page => page.classList.remove("active-page"));
  target.classList.add("active-page");

  document.querySelectorAll(".nav a[data-page]").forEach(link => {
    link.classList.toggle("active", link.dataset.page === target.id);
    if (link.dataset.page === target.id) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });

  mainNav.classList.remove("open");
  menuToggle.setAttribute("aria-expanded", "false");
  menuToggle.setAttribute("aria-label", "Open navigation");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function navigateTo(pageId) {
  if (window.location.hash !== "#" + pageId) {
    window.location.hash = pageId;
  } else {
    showPage(pageId);
  }
}

function handleNavigation(event) {
  const pageId = event.currentTarget.dataset.page;
  if (!pageId) return;
  event.preventDefault();
  navigateTo(pageId);
}

navLinks.forEach(link => {
  link.addEventListener("click", handleNavigation);
});

function loadPageFromHash() {
  const pageId = window.location.hash.replace("#", "") || "home";
  showPage(pageId);
}

window.addEventListener("hashchange", loadPageFromHash);
loadPageFromHash();

// Mobile navigation
menuToggle.addEventListener("click", () => {
  const isOpen = mainNav.classList.toggle("open");
  menuToggle.setAttribute("aria-expanded", String(isOpen));
  menuToggle.setAttribute("aria-label", isOpen ? "Close navigation" : "Open navigation");
  menuToggle.textContent = isOpen ? "×" : "☰";
});

// Popup helpers
function openModal(id) {
  const modal = document.getElementById(id);
  if (modal) {
    modal.classList.add("show");
    modal.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) {
    modal.classList.remove("show");
    modal.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
  }
}

document.querySelectorAll("[data-close]").forEach(button => {
  button.addEventListener("click", () => closeModal(button.dataset.close));
});

document.querySelectorAll(".modal-overlay").forEach(overlay => {
  overlay.addEventListener("click", event => {
    if (event.target === overlay) closeModal(overlay.id);
  });
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    document.querySelectorAll(".modal-overlay.show").forEach(modal => closeModal(modal.id));
  }
});

// Show the welcome popup once per browser session.
if (!sessionStorage.getItem("tamsuaWelcomeShown")) {
  setTimeout(() => {
    openModal("welcomeModal");
    sessionStorage.setItem("tamsuaWelcomeShown", "true");
  }, 1800);
}

// Floating quick-contact button
document.getElementById("quickContact").addEventListener("click", () => {
  openModal("quickModal");
});

// Shared mining and construction gallery
let isGalleryAuthenticated = false;
const loginForm = document.getElementById("loginForm");
const loginStatus = document.getElementById("loginStatus");
const loginSubmit = document.getElementById("loginSubmit");
const uploadForm = document.getElementById("uploadForm");
const uploadStatus = document.getElementById("uploadStatus");
const uploadSubmit = document.getElementById("uploadSubmit");

function setFormStatus(element, message, isError) {
  element.textContent = message;
  element.classList.toggle("error", Boolean(isError));
}

async function getApiResult(response) {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || "The request could not be completed. Please try again.");
  }
  return result;
}

function openGalleryUpload() {
  if (isGalleryAuthenticated) {
    openModal("uploadModal");
  } else {
    openModal("loginModal");
    document.getElementById("uploadUsername").focus();
  }
}

document.getElementById("openUploadLogin").addEventListener("click", openGalleryUpload);

function createGallerySpaces(category, containerId) {
  const container = document.getElementById(containerId);
  for (let slot = 1; slot <= 5; slot += 1) {
    const card = document.createElement("article");
    card.className = "gallery-space";
    card.dataset.category = category;
    card.dataset.slot = String(slot);

    const heading = document.createElement("h3");
    heading.textContent = `${category === "mining" ? "Mining" : "Construction"} space ${slot}`;

    const items = document.createElement("div");
    items.className = "gallery-space-items";
    card.append(heading, items);
    container.append(card);
  }
}

createGallerySpaces("mining", "miningGallery");
createGallerySpaces("construction", "constructionGallery");

function renderGalleryItems(items) {
  document.querySelectorAll(".gallery-space").forEach(space => {
    const matchingItems = items.filter(item =>
      item.category === space.dataset.category &&
      String(item.slot) === space.dataset.slot
    );
    const content = space.querySelector(".gallery-space-items");
    content.replaceChildren();

    if (matchingItems.length === 0) {
      const empty = document.createElement("p");
      empty.className = "gallery-empty";
      empty.textContent = "No photos or videos yet.";
      content.append(empty);
      return;
    }

    matchingItems.forEach(item => {
      const mediaCard = document.createElement("article");
      mediaCard.className = "gallery-item";
      const media = document.createElement(item.resource_type === "video" ? "video" : "img");
      media.src = item.media_url;

      if (item.resource_type === "video") {
        media.controls = true;
        media.preload = "metadata";
        media.playsInline = true;
      } else {
        media.loading = "lazy";
        media.alt = item.caption || "Gallery photo";
      }

      const caption = document.createElement("p");
      caption.className = "gallery-caption";
      caption.textContent = item.caption;
      const date = document.createElement("p");
      date.className = "gallery-date";
      date.textContent = new Date(item.created_at).toLocaleDateString();
      mediaCard.append(media, caption, date);
      content.append(mediaCard);
    });
  });
}

async function loadGallery() {
  const status = document.getElementById("galleryStatus");
  try {
    const result = await getApiResult(await fetch("/api/media", { cache: "no-store" }));
    renderGalleryItems(result.media);
    setFormStatus(status, "", false);
  } catch (error) {
    setFormStatus(status, error.message, true);
  }
}

loadGallery();

fetch("/api/session", { cache: "no-store" })
  .then(response => {
    isGalleryAuthenticated = response.ok;
  })
  .catch(() => {
    isGalleryAuthenticated = false;
  });

loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  loginSubmit.disabled = true;
  loginSubmit.textContent = "Signing in...";
  setFormStatus(loginStatus, "", false);

  try {
    await getApiResult(await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: loginForm.elements.username.value,
        password: loginForm.elements.password.value
      })
    }));
    isGalleryAuthenticated = true;
    loginForm.reset();
    closeModal("loginModal");
    openModal("uploadModal");
  } catch (error) {
    setFormStatus(loginStatus, error.message, true);
  } finally {
    loginSubmit.disabled = false;
    loginSubmit.textContent = "Sign in";
  }
});

uploadForm.addEventListener("submit", async event => {
  event.preventDefault();
  uploadSubmit.disabled = true;
  uploadSubmit.textContent = "Uploading...";
  setFormStatus(uploadStatus, "", false);

  try {
    const result = await getApiResult(await fetch("/api/media", {
      method: "POST",
      body: new FormData(uploadForm)
    }));
    uploadForm.reset();
    await loadGallery();
    setFormStatus(uploadStatus, "Your media has been added to the gallery.", false);
    document.getElementById("uploadCategory").value = result.media.category;
    document.getElementById("uploadSlot").value = String(result.media.slot);
  } catch (error) {
    if (error.message === "Please sign in to upload media.") {
      isGalleryAuthenticated = false;
      closeModal("uploadModal");
      openModal("loginModal");
    } else {
      setFormStatus(uploadStatus, error.message, true);
    }
  } finally {
    uploadSubmit.disabled = false;
    uploadSubmit.textContent = "Upload media";
  }
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  try {
    await getApiResult(await fetch("/api/logout", { method: "POST" }));
    isGalleryAuthenticated = false;
    closeModal("uploadModal");
  } catch (error) {
    setFormStatus(uploadStatus, error.message, true);
  }
});

// Prevent popup contact links from leaving the correct page.
document.querySelectorAll('[data-close="welcomeModal"], [data-close="quickModal"]').forEach(link => {
  link.addEventListener("click", event => {
    const pageId = link.dataset.page;
    if (pageId) {
      event.preventDefault();
      closeModal(link.dataset.close);
      navigateTo(pageId);
    }
  });
});

// Dynamic copyright year
document.getElementById("year").textContent = new Date().getFullYear();

// Formspree AJAX submission
const contactForm = document.getElementById("contactForm");
const formStatus = document.getElementById("formStatus");
const submitBtn = document.getElementById("submitBtn");

if (contactForm && formStatus && submitBtn) {
  contactForm.addEventListener("submit", async event => {
  event.preventDefault();

    const endpoint = contactForm.getAttribute("action");

    if (!endpoint || !endpoint.startsWith("https://formspree.io/f/")) {
      formStatus.textContent = "The message form is not configured correctly. Please contact us on WhatsApp.";
      formStatus.className = "form-status error";
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Sending...";
    formStatus.textContent = "";
    formStatus.className = "form-status";

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        body: new FormData(contactForm),
        headers: { Accept: "application/json" }
      });
      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        const errorMessage = result.errors?.map(error => error.message).join(" ") ||
          "We could not send your message. Please try again.";
        throw new Error(errorMessage);
      }

      formStatus.textContent = "Thank you! Your message has been sent successfully.";
      contactForm.reset();
    } catch (error) {
      formStatus.textContent = error.message || "Something went wrong. Please try again or use WhatsApp.";
      formStatus.className = "form-status error";
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Send message ↗";
    }
  });
}