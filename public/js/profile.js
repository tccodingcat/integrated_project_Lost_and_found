document.addEventListener("DOMContentLoaded", () => {
  const allowedImageTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
  const profileContainer = document.getElementById("profilePictureContainer");
  const fileInput = document.getElementById("profileImage");
  const imageForm = document.getElementById("profileImageForm");
  const imageError = document.getElementById("imageError");

  if (profileContainer && fileInput && imageForm) {
    profileContainer.addEventListener("click", () => {
      fileInput.click();
    });

    fileInput.addEventListener("change", (e) => {
      if (imageError) imageError.textContent = "";

      const file = e.target.files && e.target.files[0];
      if (!file) return;

      const maxBytes = 2 * 1024 * 1024;

      if (!allowedImageTypes.has(file.type)) {
        if (imageError) imageError.textContent = "Only PNG, JPEG, GIF, or WebP images are allowed.";
        fileInput.value = "";
        return;
      }

      if (file.size > maxBytes) {
        if (imageError) imageError.textContent = "Image is too large (max 2MB).";
        fileInput.value = "";
        return;
      }

      imageForm.submit();
    });
  }

  const passwordForm = document.getElementById("passwordForm");
  const passwordError = document.getElementById("passwordError");

  if (passwordForm) {
    passwordForm.addEventListener("submit", (e) => {
      const newPassword = document.getElementById("newPassword")?.value || "";
      const confirmPassword = document.getElementById("confirmPassword")?.value || "";

      if (passwordError) passwordError.textContent = "";

      if (newPassword !== confirmPassword) {
        e.preventDefault();
        if (passwordError) passwordError.textContent = "New passwords do not match.";
      }
    });
  }
});
