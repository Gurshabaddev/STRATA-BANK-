package bank.strata.core;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import org.springframework.security.web.csrf.CsrfException;
import org.springframework.web.filter.OncePerRequestFilter;

@Configuration
@ConditionalOnWebApplication
class WebSecurity {
    static final String COOKIE = "__Host-Strata";
    static final String RENEWAL = "__Host-Strata-Renewal";
    static String operation(HttpServletRequest request) {
        return switch (request.getRequestURI()) {
            case "/api/login" -> "LOGIN";
            case "/api/mfa" -> "LOGIN_MFA";
            case "/api/logout" -> "LOGOUT";
            case "/api/me" -> "PROFILE";
            case "/api/devices" -> "DEVICES";
            case "/api/password" -> "PASSWORD";
            case "/api/refresh" -> "REFRESH";
            case "/api/audit" -> "AUDIT";
            case "/api/transfers/challenge" -> "TRANSFER_OTP";
            case "/api/transfers/confirm" -> "TRANSFER_MFA";
            default -> {
                if (request.getRequestURI().startsWith("/api/accounts/")) yield "BALANCE";
                if (request.getRequestURI().startsWith("/api/receipts/")) yield "RECEIPT";
                yield "HTTP";
            }
        };
    }
    static String digest(HttpServletRequest request) {
        if (request.getCookies()!=null) {
            for (Cookie cookie : request.getCookies()) {
                if (COOKIE.equals(cookie.getName())) return SecurityService.digest(cookie.getValue());
            }
        }
        return null;
    }

    @Bean
    SecurityFilterChain security(HttpSecurity http, SecurityService auth) throws Exception {
        var csrf = new CookieCsrfTokenRepository();
        csrf.setCookieName("__Host-Strata-CSRF");
        csrf.setCookieCustomizer(c -> c.secure(true).httpOnly(true).sameSite("Strict").path("/"));
        var limiter = new LoginThrottle(60,System::nanoTime);
        var sessionFilter = new OncePerRequestFilter() {
            @Override protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain next)
                    throws ServletException, IOException {
                String session = digest(req);
                if ("POST".equals(req.getMethod()) && !limiter.allow(operation(req))) {
                    res.setHeader("Retry-After","60");
                    refuse(auth,req,res,429,"THROTTLED");
                    return;
                }
                if (session!=null && req.getRequestURI().startsWith("/api/")) {
                    LoginSession user = auth.identify(session);
                    if (user!=null) {
                        var context = SecurityContextHolder.createEmptyContext();
                        context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(user,null,
                                List.of(new SimpleGrantedAuthority("ROLE_" + user.role()))));
                        SecurityContextHolder.setContext(context);
                    }
                }
                next.doFilter(req,res);
            }
        };
        return http.sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .requestCache(c -> c.disable()).logout(c -> c.disable())
                .httpBasic(c -> c.disable()).formLogin(c -> c.disable())
                .csrf(c -> c.csrfTokenRepository(csrf).csrfTokenRequestHandler(new CsrfTokenRequestAttributeHandler()))
                .addFilterAfter(sessionFilter,CsrfFilter.class)
                .headers(h -> h.contentSecurityPolicy(c -> c.policyDirectives(
                        "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")))
                .exceptionHandling(e -> e.authenticationEntryPoint((req,res,ex) ->
                        refuse(auth,req,res,401,"UNAUTHENTICATED"))
                        .accessDeniedHandler((req,res,ex) -> refuse(auth,req,res,403,
                                ex instanceof CsrfException ? "CSRF" : "DENIED")))
                .authorizeHttpRequests(a -> a
                        .requestMatchers(HttpMethod.GET,"/","/index.html","/access.css","/access.js","/api/csrf").permitAll()
                        .requestMatchers(HttpMethod.POST,"/api/login","/api/mfa").permitAll()
                        .requestMatchers(HttpMethod.GET,"/api/me","/api/devices").authenticated()
                        .requestMatchers(HttpMethod.POST,"/api/password","/api/logout","/api/refresh").authenticated()
                        .requestMatchers(HttpMethod.GET,"/api/audit").hasAnyRole("ADMIN","AUDITOR")
                        .requestMatchers(HttpMethod.GET,"/api/accounts/*/balance","/api/receipts/*")
                            .hasAnyRole("CUSTOMER","TELLER","MANAGER","ADMIN","AUDITOR")
                        .requestMatchers(HttpMethod.POST,"/api/transfers/challenge","/api/transfers/confirm")
                            .hasRole("CUSTOMER")
                        .anyRequest().denyAll())
                .build();
    }

    private static void refuse(SecurityService auth,HttpServletRequest req,HttpServletResponse res,
                               int status,String reason) throws IOException {
        auth.audit(digest(req),operation(req),reason);
        res.setStatus(status);
        res.setContentType("application/json");
        res.getWriter().write("{\"error\":\"" + reason + "\"}");
    }
}
