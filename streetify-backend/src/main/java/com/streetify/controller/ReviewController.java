package com.streetify.controller;

import com.streetify.dao.ReviewDAO;
import com.streetify.dao.UserDAO;
import com.streetify.dto.ReviewResponseDTO;
import com.streetify.dto.ReviewSubmitDTO;
import com.streetify.entity.Review;
import com.streetify.entity.User;
import com.streetify.security.JwtUtil;
import com.streetify.service.ReviewService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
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
 * ReviewController — Post-trip review submission endpoints.
 *
 * Routes:
 *   POST /api/reviews          → Submit a review (PASSENGER)
 *   GET  /api/reviews/driver/{driverId} → Get driver's reviews (public)
 */
@RestController
@RequestMapping("/api/reviews")
public class ReviewController {

    private final ReviewService reviewService;
    private final JwtUtil jwtUtil;
    private final UserDAO userDAO;
    private final ReviewDAO reviewDAO;

    public ReviewController(ReviewService reviewService, JwtUtil jwtUtil, UserDAO userDAO, ReviewDAO reviewDAO) {
        this.reviewService = reviewService;
        this.jwtUtil = jwtUtil;
        this.userDAO = userDAO;
        this.reviewDAO = reviewDAO;
    }

    /**
     * POST /api/reviews
     *
     * Passenger submits a 1–5 star review for a completed trip.
     * Updates driver's average rating.
     * Frontend: Review.tsx "Submit Review" button.
     *
     * @param dto           ReviewSubmitDTO { tripId, rating, comment }
     * @param authorization Bearer JWT
     */
    @PostMapping
    @PreAuthorize("hasAnyRole('PASSENGER','ADMIN')")
    public ResponseEntity<ReviewResponseDTO> submitReview(
            @Valid @RequestBody ReviewSubmitDTO dto,
            @RequestHeader("Authorization") String authorization,
            @RequestParam(required = false) String passengerEmail
    ) {
        Long passengerId = jwtUtil.extractUserId(authorization.substring(7));
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        boolean isAdmin = auth != null && auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()));
        if (isAdmin && passengerEmail != null && !passengerEmail.isBlank()) {
            User targetUser = userDAO.findByEmail(passengerEmail.trim()).orElse(null);
            if (targetUser != null) {
                passengerId = targetUser.getId();
            }
        }
        Review review = reviewService.submitReview(passengerId, dto);
        return ResponseEntity.status(HttpStatus.CREATED).body(new ReviewResponseDTO(review));
    }

    /**
     * GET /api/reviews/driver/{driverId}
     *
     * Returns all reviews for a specific driver.
     */
    @GetMapping("/driver/{driverId}")
    public ResponseEntity<List<ReviewResponseDTO>> getDriverReviews(@PathVariable Long driverId) {
        List<ReviewResponseDTO> reviews = reviewService.getDriverReviews(driverId).stream()
                .map(ReviewResponseDTO::new)
                .toList();
        return ResponseEntity.ok(reviews);
    }

    @GetMapping("/my")
    @PreAuthorize("hasAnyRole('PASSENGER','ADMIN')")
    @Transactional(readOnly = true)
    public ResponseEntity<List<Map<String, Object>>> getMyReviews(
            @RequestHeader("Authorization") String authorization,
            @RequestParam(required = false) String passengerEmail
    ) {
        Long passengerId = jwtUtil.extractUserId(authorization.substring(7));
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        boolean isAdmin = auth != null && auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()));
        if (isAdmin && passengerEmail != null && !passengerEmail.isBlank()) {
            User targetUser = userDAO.findByEmail(passengerEmail.trim()).orElse(null);
            if (targetUser != null) {
                passengerId = targetUser.getId();
            }
        }
        List<Review> list = reviewDAO.findByPassengerIdOrderByCreatedAtDesc(passengerId);
        List<Map<String, Object>> result = list.stream().map(r -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", r.getId());
            m.put("tripId", r.getTrip() != null ? r.getTrip().getId() : null);
            m.put("rating", r.getRating());
            m.put("comment", r.getComment() != null ? r.getComment() : "");
            m.put("driverName", r.getDriver() != null ? r.getDriver().getFullName() : "Driver");
            m.put("from", r.getTrip() != null && r.getTrip().getPickupAddress() != null ? r.getTrip().getPickupAddress() : "");
            m.put("to", r.getTrip() != null && r.getTrip().getDropoffAddress() != null ? r.getTrip().getDropoffAddress() : "");
            m.put("date", r.getCreatedAt() != null ? r.getCreatedAt().toLocalDate().toString() : "");
            m.put("time", r.getCreatedAt() != null ? r.getCreatedAt().toLocalTime().toString().substring(0, 5) : "");
            return m;
        }).toList();
        return ResponseEntity.ok(result);
    }
}
