document.getElementById("loginForm").addEventListener("submit", async (e) => {
	e.preventDefault();
	const username = document.getElementById("username").value.trim();
	const password = document.getElementById("password").value;
	const errorEl = document.getElementById("errorMessage");
	errorEl.textContent = "";

	try {
		const res = await fetch("/api/login", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ username, password }),
		});
		const data = await res.json();
		if (res.ok && data.success) {
			if (data.token) {
				localStorage.setItem("musicx_token", data.token);
			}
			window.location.href = "/";
		} else {
			errorEl.textContent = data.error || "Invalid credentials";
		}
	} catch {
		errorEl.textContent = "Network error while signing in.";
	}
});
