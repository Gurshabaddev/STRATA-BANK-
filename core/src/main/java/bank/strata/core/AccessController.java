package bank.strata.core;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestController
@ConditionalOnWebApplication
@RequestMapping("/api")
final class AccessController {
    private final SecurityService auth;
    private final CoreBank bank;
    AccessController(SecurityService auth, CoreBank bank) {
        this.auth = auth;
        this.bank = bank;
    }

    record Login(String username, String password) {}
    record Verify(String reference, String code) {}
    record Password(String currentPassword, String newPassword) {}
    record Payment(long source, long target, BigDecimal amount, String key) {}
    record Challenge(String reference) {}

    @GetMapping("/csrf")
    Map<String,String> csrf(CsrfToken token) { return Map.of("token",token.getToken()); }

    @PostMapping("/login")
    Challenge login(@RequestBody Login request) {
        return new Challenge(auth.login(request.username(), request.password()));
    }

    private static void cookie(HttpServletResponse response, String name, String value) {
        var builder = ResponseCookie.from(name, value).httpOnly(true)
                .secure(true).sameSite("Strict").path("/");
        if (value.isEmpty()) builder.maxAge(0);
        response.addHeader("Set-Cookie",builder.build().toString());
    }

    private static void cookies(HttpServletResponse response, SecurityService.SessionKeys keys) {
        cookie(response,WebSecurity.COOKIE,keys==null ? "" : keys.session());
        cookie(response,WebSecurity.RENEWAL,keys==null ? "" : keys.renewal());
    }

    @PostMapping("/mfa")
    void mfa(@RequestBody Verify request, HttpServletResponse response,
             @RequestHeader(name="User-Agent",required=false) String agent) {
        cookies(response,auth.verifyLogin(request.reference(), request.code(),agent));
    }

    @PostMapping("/refresh")
    void refresh(@AuthenticationPrincipal LoginSession user,HttpServletResponse response,
                 @CookieValue(name=WebSecurity.RENEWAL, required=false) String previous) {
        cookies(response,auth.renew(user,previous));
    }

    @GetMapping("/devices")
    List<CoreBank.Device> devices(@AuthenticationPrincipal LoginSession user) {
        return bank.devices(user.actor());
    }

    @GetMapping("/me")
    Map<String,String> me(@AuthenticationPrincipal LoginSession user) {
        auth.audit(user.digest(),"PROFILE","OK");
        return Map.of("username",user.username(),"role",user.role());
    }

    @PostMapping("/logout")
    void logout(@AuthenticationPrincipal LoginSession user,HttpServletResponse response) {
        auth.logout(user);
        cookies(response,null);
    }

    @PostMapping("/password")
    void password(@AuthenticationPrincipal LoginSession user,@RequestBody Password request,
                  HttpServletResponse response) {
        auth.changePassword(user,request.currentPassword(),request.newPassword());
        cookies(response,null);
    }

    @GetMapping("/accounts/{account}/balance")
    Map<String,String> balance(@AuthenticationPrincipal LoginSession user,@PathVariable long account) {
        return Map.of("amount",bank.balance(user.actor(),account).toPlainString());
    }

    @GetMapping("/receipts/{journal}")
    Ledger.Receipt receipt(@AuthenticationPrincipal LoginSession user,@PathVariable long journal) {
        return bank.receipt(user.actor(),journal);
    }

    @PostMapping("/transfers/challenge")
    Challenge transfer(@AuthenticationPrincipal LoginSession user,@RequestBody Payment request) {
        return new Challenge(auth.payment(user,request.source(),request.target(),request.amount(),request.key()));
    }

    @PostMapping("/transfers/confirm")
    Map<String,Long> confirm(@AuthenticationPrincipal LoginSession user,@RequestBody Verify request) {
        return Map.of("journal",auth.confirmPayment(user,request.reference(),request.code()));
    }

    @GetMapping("/audit")
    List<Ledger.Event> audit(@AuthenticationPrincipal LoginSession user) {
        return bank.audit(user.actor());
    }

    @ExceptionHandler(BankException.class)
    ResponseEntity<Map<String,String>> rejection(BankException ex) {
        String message = ex.getMessage();
        int status = switch (message) {
            case "INVALID_LOGIN","INVALID_CODE" -> 401;
            case "DENIED","UNKNOWN_ACCOUNT","UNKNOWN_JOURNAL" -> 403;
            case "THROTTLED" -> 429;
            case "KEY_CONFLICT" -> 409;
            default -> 400;
        };
        return ResponseEntity.status(status).body(Map.of("error",status==403 ? "DENIED" : message));
    }

    @ExceptionHandler({HttpMessageNotReadableException.class,MethodArgumentTypeMismatchException.class})
    ResponseEntity<Map<String,String>> invalid(HttpServletRequest req) {
        auth.audit(WebSecurity.digest(req),WebSecurity.operation(req),"INVALID");
        return ResponseEntity.badRequest().body(Map.of("error","INVALID_REQUEST"));
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<Map<String,String>> unavailable(HttpServletRequest req) {
        auth.audit(WebSecurity.digest(req),WebSecurity.operation(req),"FAILED");
        return ResponseEntity.internalServerError().body(Map.of("error","UNAVAILABLE"));
    }
}
