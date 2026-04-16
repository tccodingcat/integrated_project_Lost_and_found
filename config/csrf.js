import csurf from "csurf";

// Session-based CSRF protection (works with express-session).
// We keep it cookie:false so the token must be provided in request body for HTML forms.
const csrfProtection = csurf({ cookie: false });

export const setCsrfToken = (req, res, next) => {
  // csurf middleware attaches req.csrfToken()
  res.locals.csrfToken = req.csrfToken();
  next();
};

export default csrfProtection;

