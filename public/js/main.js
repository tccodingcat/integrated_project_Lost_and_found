const csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";

$(function () {
  const currentPath = window.location.pathname;

  $("nav .nav-links a").each((_, link) => {
    const $link = $(link);
    if ($link.attr("href") === currentPath) {
      $link.addClass("active");
    }
  });

  $("#searchInput").on("input", (event) => {
    const query = String(event.target.value || "").toLowerCase();

    $(".notice").each((_, notice) => {
      const matches = String($(notice).text()).toLowerCase().includes(query);
      $(notice).toggle(matches);
    });
  });

  $(".flash-alert").each((_, alertNode) => {
    const bsAlert = bootstrap.Alert.getOrCreateInstance(alertNode);
    const timeout = window.setTimeout(() => {
      bsAlert.close();
    }, 3000);

    alertNode.addEventListener("closed.bs.alert", () => {
      window.clearTimeout(timeout);
    });
  });
});

// DOM Elements
const modal = document.getElementById("imageModal");
const modalImage = document.getElementById("modalImage");
const modalClose = document.querySelector(".modal-close");

// Global click handler
document.addEventListener("click", (e) => {
  // Image modal open
  if (e.target.classList.contains("notice-image")) {
    if (!modal || !modalImage) return;

    e.preventDefault();
    modalImage.src = e.target.src;
    modal.classList.add("show");
    document.body.style.overflow = "hidden";
  }

  // Delete notice
  const deleteBtn = e.target.closest(".notice-delete-btn");

  if (deleteBtn) {
    e.preventDefault();

    const noticeId = deleteBtn.dataset.id;

    if (!confirm("Are you sure you want to delete this notice?")) return;

    deleteNotice(noticeId);
  }
});

// Close modal function
function closeModal() {
  if (!modal) return;

  modal.classList.remove("show");
  document.body.style.overflow = "auto";
}

// Delete notice function
async function deleteNotice(noticeId) {
  try {
    const response = await fetch(`/notices/${encodeURIComponent(noticeId)}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
      },
    });

    if (response.ok) {
      alert("Notice deleted successfully.");
      location.reload();
    } else {
      const error = await response.json();
      alert("Error: " + (error.error || "Could not delete notice"));
    }
  } catch (error) {
    console.error("Error deleting notice:", error);
    alert("Error deleting notice: " + error.message);
  }
}

// Close modal when clicking X
if (modalClose) {
  modalClose.addEventListener("click", (e) => {
    e.stopPropagation();
    closeModal();
  });
}

// Close modal when clicking outside image
if (modal) {
  modal.addEventListener("click", (e) => {
    if (e.target === modal) {
      closeModal();
    }
  });
}

// Close modal with ESC key
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeModal();
  }
});
