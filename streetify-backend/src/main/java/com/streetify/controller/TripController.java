package com.streetify.controller;

import com.streetify.dao.UserDAO;
import com.streetify.dto.FareEstimateDTO;
import com.streetify.dto.TripRequestDTO;
import com.streetify.dto.TripResponseDTO;
import com.streetify.dto.AvailableTripDTO;
import com.streetify.entity.User;
import com.streetify.security.JwtUtil;
import com.streetify.service.DispatchService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import com.streetify.entity.Trip;

/**
 * TripController — Ride booking and dispatch REST endpoints.
 *
 * Routes:
 *   POST /api/rides/estimate   → Fare estimate (PASSENGER)
 *   POST /api/rides/book       → Book a trip (PASSENGER)
 *   POST /api/rides/accept/{tripId} → Driver accepts a trip (DRIVER)
 *   GET  /api/rides/available  → List REQUESTED trips (DRIVER)
 *   GET  /api/rides/history    → Passenger trip history (PASSENGER)
 *
 * All bodies bound via @RequestBody + DTOs. No manual JSON extraction.
 */
@RestController
@RequestMapping("/api/rides")
public class TripController {

    private final DispatchService dispatchService;
    private final JwtUtil jwtUtil;
    private final UserDAO userDAO;

    public TripController(DispatchService dispatchService, JwtUtil jwtUtil, UserDAO userDAO) {
        this.dispatchService = dispatchService;
        this.jwtUtil = jwtUtil;
        this.userDAO = userDAO;
    }

    // ─── Fare Estimation ─────────────────────────────────────────────────────

    /**
     * POST /api/rides/estimate
     *
     * Calculates fare for given pickup/dropoff and ride type.
     * Frontend: Booking.tsx "Get Fare Estimate" button.
     *
     * @param dto TripRequestDTO with coordinates and rideType
     */
    @PostMapping("/estimate")
    @PreAuthorize("hasAnyRole('PASSENGER','ADMIN')")
    public ResponseEntity<FareEstimateDTO> estimateFare(
            @Valid @RequestBody TripRequestDTO dto
    ) {
        FareEstimateDTO estimate = dispatchService.estimateFare(dto);
        return ResponseEntity.ok(estimate);
    }

    // ─── Book Trip ────────────────────────────────────────────────────────────

    /**
     * POST /api/rides/book
     *
     * Books a ride for the authenticated passenger.
     * Saves trip to DB and broadcasts to drivers via WebSocket /topic/trips.
     * Frontend: Booking.tsx "Book <type> — LKR xxx" button.
     *
     * @param dto           TripRequestDTO
     * @param authorization Bearer token from Authorization header
     */
    @PostMapping("/book")
    @PreAuthorize("hasAnyRole('PASSENGER','ADMIN')")
    public ResponseEntity<TripResponseDTO> bookTrip(
            @Valid @RequestBody TripRequestDTO dto,
            @RequestHeader("Authorization") String authorization,
            @RequestParam(required = false) String passengerEmail
    ) {
        Long passengerId = resolveTargetUserId(authorization, passengerEmail);
        TripResponseDTO response = dispatchService.bookTrip(passengerId, dto);
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    // ─── Accept Trip (Driver) ─────────────────────────────────────────────────

    /**
     * POST /api/rides/accept/{tripId}
     *
     * Driver accepts an available trip request.
     * Notifies passenger via WebSocket /user/{email}/queue/trips.
     * Frontend: Driver.tsx "Accept Trip" button.
     *
     * @param tripId        the trip to accept
     * @param authorization Bearer token
     */
    @PostMapping("/accept/{tripId}")
    @PreAuthorize("hasAnyRole('DRIVER','ADMIN')")
    public ResponseEntity<TripResponseDTO> acceptTrip(
            @PathVariable Long tripId,
            @RequestHeader("Authorization") String authorization,
            @RequestParam(required = false) String driverEmail
    ) {
        Long driverId = resolveTargetUserId(authorization, driverEmail);
        TripResponseDTO response = dispatchService.acceptTrip(driverId, tripId);
        return ResponseEntity.ok(response);
    }

    @PostMapping("/{tripId}/complete-demo")
    @PreAuthorize("hasAnyRole('PASSENGER','DRIVER','ADMIN')")
    public ResponseEntity<Map<String, Object>> completeDemoTrip(@PathVariable Long tripId) {
        Trip completed = dispatchService.completeDemoTrip(tripId);
        return ResponseEntity.ok(Map.of(
                "tripId", completed.getId(),
                "status", completed.getStatus().name()
        ));
    }

    // ─── Available Trips (Driver) ─────────────────────────────────────────────

    /**
     * GET /api/rides/available
     *
     * Returns all REQUESTED (unmatched) trips in the system.
     * Drivers see this list to manually accept if needed.
     */
    @GetMapping("/available")
    @PreAuthorize("hasAnyRole('DRIVER','ADMIN')")
    public ResponseEntity<List<AvailableTripDTO>> getAvailableTrips() {
        return ResponseEntity.ok(dispatchService.getRequestedTrips());
    }

    @GetMapping("/available-test")
    public ResponseEntity<List<AvailableTripDTO>> getAvailableTripsTest() {
        return ResponseEntity.ok(dispatchService.getRequestedTrips());
    }

    // ─── Passenger Trip History ───────────────────────────────────────────────

    /**
     * GET /api/rides/history
     *
     * Returns the authenticated passenger's trip history, newest first.
     * Frontend: History.tsx (passenger view).
     */
    @GetMapping("/history")
    @PreAuthorize("hasAnyRole('PASSENGER','ADMIN')")
    public ResponseEntity<List<java.util.Map<String, Object>>> getPassengerHistory(
            @RequestHeader("Authorization") String authorization,
            @RequestParam(required = false) String passengerEmail
    ) {
        Long passengerId = resolveTargetUserId(authorization, passengerEmail);
        List<java.util.Map<String, Object>> history = dispatchService.getPassengerHistory(passengerId);
        return ResponseEntity.ok(history);
    }

    // ─── Driver Trip History ──────────────────────────────────────────────────

    /**
     * GET /api/rides/driver/history
     *
     * Returns the authenticated driver's trip history, newest first.
     * Frontend: History.tsx / Driver.tsx (driver view).
     */
    @GetMapping("/driver/history")
    @PreAuthorize("hasAnyRole('DRIVER','ADMIN')")
    public ResponseEntity<List<java.util.Map<String, Object>>> getDriverHistory(
            @RequestHeader("Authorization") String authorization,
            @RequestParam(required = false) String driverEmail
    ) {
        Long driverId = resolveTargetUserId(authorization, driverEmail);
        List<java.util.Map<String, Object>> history = dispatchService.getDriverHistory(driverId);
        return ResponseEntity.ok(history);
    }

    private Long resolveTargetUserId(String authorization, String targetEmail) {
        Long userId = extractUserId(authorization);
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        boolean isAdmin = auth != null && auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()));
        if (isAdmin && targetEmail != null && !targetEmail.isBlank()) {
            User targetUser = userDAO.findByEmail(targetEmail.trim()).orElse(null);
            if (targetUser != null) {
                return targetUser.getId();
            }
        } else if (userId == null && auth != null) {
            User currentUser = userDAO.findByEmail(auth.getName()).orElse(null);
            if (currentUser != null) {
                return currentUser.getId();
            }
        }
        return userId;
    }

    // ─── Cancel Trip ──────────────────────────────────────────────────────────

    /**
     * POST /api/rides/{tripId}/cancel
     *
     * Cancels an active or requested trip (by passenger or driver).
     * Frontend: Booking.tsx "Cancel Ride" or "Cancel Search".
     */
    @PostMapping("/{tripId}/cancel")
    @PreAuthorize("hasAnyRole('PASSENGER','DRIVER','ADMIN')")
    public ResponseEntity<Map<String, Object>> cancelTrip(
            @PathVariable Long tripId,
            @RequestBody(required = false) Map<String, String> body,
            @RequestHeader("Authorization") String authorization
    ) {
        Long userId = extractUserId(authorization);
        String reason = (body != null && body.containsKey("reason")) ? body.get("reason") : "PASSENGER_CANCELLED";
        Trip cancelled = dispatchService.cancelTrip(userId, tripId, reason);
        return ResponseEntity.ok(Map.of(
                "tripId", cancelled.getId(),
                "status", "CANCELLED",
                "message", "Trip cancelled successfully"
        ));
    }

    // ─── Helper ───────────────────────────────────────────────────────────────

    private Long extractUserId(String authorization) {
        String token = authorization.substring(7); // Remove "Bearer "
        return jwtUtil.extractUserId(token);
    }
}
