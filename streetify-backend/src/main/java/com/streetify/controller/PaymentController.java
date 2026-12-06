package com.streetify.controller;

import com.streetify.dao.PaymentDAO;
import com.streetify.dao.UserDAO;
import com.streetify.dto.PaymentReceiptDTO;
import com.streetify.dto.PaymentRequestDTO;
import com.streetify.entity.Payment;
import com.streetify.entity.User;
import com.streetify.security.JwtUtil;
import com.streetify.service.PaymentService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * PaymentController — Payment processing REST endpoint.
 *
 * Routes:
 *   POST /api/payments/process → Process payment for a completed trip (PASSENGER)
 *
 * All bodies bound via @RequestBody + DTO. No manual JSON extraction.
 * @Transactional is on the service layer (PaymentService), not here.
 */
@RestController
@RequestMapping("/api/payments")
public class PaymentController {

    private final PaymentService paymentService;
    private final JwtUtil jwtUtil;
    private final PaymentDAO paymentDAO;
    private final UserDAO userDAO;

    public PaymentController(PaymentService paymentService, JwtUtil jwtUtil, PaymentDAO paymentDAO, UserDAO userDAO) {
        this.paymentService = paymentService;
        this.jwtUtil = jwtUtil;
        this.paymentDAO = paymentDAO;
        this.userDAO = userDAO;
    }

    private Long resolvePassengerId(String authorization, String passengerEmail) {
        Long passengerId = jwtUtil.extractUserId(authorization.substring(7));
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        boolean isAdmin = auth != null && auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()));
        if (isAdmin && passengerEmail != null && !passengerEmail.isBlank()) {
            User targetUser = userDAO.findByEmail(passengerEmail.trim()).orElse(null);
            if (targetUser != null) {
                return targetUser.getId();
            }
        }
        return passengerId;
    }

    @PostMapping("/process")
    @PreAuthorize("hasAnyRole('PASSENGER','ADMIN')")
    public ResponseEntity<PaymentReceiptDTO> processPayment(
            @Valid @RequestBody PaymentRequestDTO dto,
            @RequestHeader("Authorization") String authorization,
            @RequestParam(required = false) String passengerEmail
    ) {
        Long passengerId = resolvePassengerId(authorization, passengerEmail);
        PaymentReceiptDTO receipt = paymentService.processPayment(passengerId, dto);
        return ResponseEntity.ok(receipt);
    }

    @GetMapping("/my")
    @PreAuthorize("hasAnyRole('PASSENGER','ADMIN')")
    @Transactional(readOnly = true)
    public ResponseEntity<List<Map<String, Object>>> getMyPayments(
            @RequestHeader("Authorization") String authorization,
            @RequestParam(required = false) String passengerEmail
    ) {
        Long passengerId = resolvePassengerId(authorization, passengerEmail);
        List<Payment> list = paymentDAO.findByPassengerIdOrderByCreatedAtDesc(passengerId);
        List<Map<String, Object>> result = list.stream().map(p -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", p.getId());
            m.put("tripId", p.getTrip() != null ? p.getTrip().getId() : null);
            m.put("amount", p.getGrossAmount() != null ? p.getGrossAmount() : 0.0);
            m.put("method", p.getPaymentMethod() != null ? p.getPaymentMethod() : "CASH");
            m.put("status", p.getStatus() != null ? p.getStatus().name() : "SUCCESS");
            m.put("transactionId", "TXN-" + p.getId());
            m.put("date", p.getCreatedAt() != null ? p.getCreatedAt().toLocalDate().toString() : "");
            m.put("time", p.getCreatedAt() != null ? p.getCreatedAt().toLocalTime().toString().substring(0, 5) : "");
            m.put("from", p.getTrip() != null && p.getTrip().getPickupAddress() != null ? p.getTrip().getPickupAddress() : "");
            m.put("to", p.getTrip() != null && p.getTrip().getDropoffAddress() != null ? p.getTrip().getDropoffAddress() : "");
            return m;
        }).toList();
        return ResponseEntity.ok(result);
    }
}
